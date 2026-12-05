import { APP_TOOL_OPERATION, searchToolEntries, TOOL_CATALOG_MAX_TOOLS, validateToolArgs, validateToolCatalog, type ToolCatalog } from "@fruit/contracts/tools";
import * as all from "@fruit/contracts";
/** tooling/e2e/fixtures/sample-tools.json, the catalog the stage suite registers (apps-stage.mjs). */
const SAMPLE_TOOLS = {"catalogVersion": 1, "app": "sample", "tools": [{"name": "sample_byte_count", "readOnly": true, "description": "Count a stored document's bytes and lines, and report its sha256 (the sample app's read-only tool).", "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false}}, {"name": "sample_stamp", "readOnly": false, "description": "Append a short stamp line to the end of a document, saving a new version (the sample app's writing tool).", "inputSchema": {"type": "object", "properties": {"text": {"type": "string", "minLength": 1, "maxLength": 80}}, "required": ["text"], "additionalProperties": false}}]};
const sampleTools = (): ToolCatalog => JSON.parse(JSON.stringify(SAMPLE_TOOLS));
const pathsOf = (x: unknown, app?: string) => {
  const r = validateToolCatalog(x, app);
  return r.ok ? [] : r.errors.map((e) => e.path).sort();
};

describe("tool catalog contract (FC5)", () => {
  it("accepts the sample app's catalog and returns only the known keys", () => {
    const r = validateToolCatalog({ ...sampleTools(), tools: sampleTools().tools.map((t) => ({ ...t })) }, "sample");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.catalog.tools.map((t) => t.name)).toEqual(["sample_byte_count", "sample_stamp"]);
    expect(APP_TOOL_OPERATION).toBe("tool");
    expect(all.validateToolCatalog).toBe(validateToolCatalog);
  });

  it("reports every error with its path", () => {
    const t = sampleTools().tools[0]!;
    expect(pathsOf(null)).toEqual([""]);
    expect(pathsOf({ ...sampleTools(), catalogVersion: 2, extra: 1 })).toEqual(["catalogVersion", "extra"]);
    expect(pathsOf(sampleTools(), "pdf")).toEqual(["app"]);
    expect(pathsOf({ ...sampleTools(), tools: [] })).toEqual(["tools"]);
    expect(
      pathsOf({
        ...sampleTools(),
        tools: [{ ...t, name: "Bad Name" }, { ...t, readOnly: "yes" }, t, { ...t, description: "" }, { ...t, inputSchema: { type: "string" } }, { ...t, name: "other", extra: true }, 3],
      }),
    ).toEqual(["tools[0].name", "tools[1].readOnly", "tools[2].name", "tools[3].description", "tools[3].name", "tools[4].inputSchema", "tools[4].name", "tools[5].extra", "tools[6]"]);
    const many = Array.from({ length: TOOL_CATALOG_MAX_TOOLS + 1 }, (_, i) => ({ ...t, name: `t${i}` }));
    expect(pathsOf({ ...sampleTools(), tools: many })).toEqual(["tools"]);
    const big = [{ ...t, inputSchema: { type: "object", description: "x".repeat(600 * 1024) } }];
    expect(pathsOf({ ...sampleTools(), tools: big })).toEqual([""]);
  });

  it("searches by every word, a name match first, ties by app then name", () => {
    const e = (app: string, name: string, description: string) => ({ app, name, description });
    const entries = [e("pdf", "page_rotate", "Rotate pages"), e("sample", "sample_stamp", "Append a stamp line"), e("drive", "doc_get", "Read a document's pages"), e("pdf", "page_delete", "Delete pages")];
    expect(searchToolEntries(entries, "rotate pages", 5).map((x) => x.name)).toEqual(["page_rotate", "doc_get", "page_delete"]); // "pages" ≠ "page": a tie, drive before pdf
    expect(searchToolEntries(entries, "stamp", 5).map((x) => x.app)).toEqual(["sample"]);
    expect(searchToolEntries(entries, "  ", 5)).toEqual([]);
    expect(searchToolEntries(entries, "pages", 1)).toHaveLength(1);
  });
});

describe("tool arguments against the inputSchema (FC7)", () => {
  const stamp = SAMPLE_TOOLS.tools[1]!.inputSchema as Record<string, unknown>;
  const paths = (schema: Record<string, unknown>, args: unknown) => validateToolArgs(schema, args).map((e) => `${e.path} ${e.message}`);

  it("accepts arguments that fit", () => {
    expect(validateToolArgs(stamp, { text: "hello" })).toEqual([]);
    expect(validateToolArgs({ type: "object", properties: { n: { type: "number", minimum: 0 } } }, { n: 3 })).toEqual([]);
  });

  it("reports each problem with its path", () => {
    expect(paths(stamp, {})).toEqual(["arguments.text is required"]);
    expect(paths(stamp, { text: 7 })).toEqual(["arguments.text must be string"]);
    expect(paths(stamp, { text: "" })).toEqual(["arguments.text must be at least 1 characters"]);
    expect(paths(stamp, { text: "x".repeat(81) })).toEqual(["arguments.text must be at most 80 characters"]);
    expect(paths(stamp, { text: "ok", extra: 1 })).toEqual(["arguments.extra is not an argument of this tool"]);
    expect(paths(stamp, [])).toEqual(["arguments must be object"]);
  });

  it("covers enums, integers, arrays, nested objects and patterns", () => {
    const schema = {
      type: "object",
      properties: {
        mode: { enum: ["a", "b"] },
        pages: { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, maxItems: 3 },
        box: { type: "object", properties: { w: { type: "number" } }, required: ["w"] },
        id: { type: "string", pattern: "^doc_[0-9a-f]{4}$" },
        maybe: { type: ["string", "null"] },
      },
    };
    expect(validateToolArgs(schema, { mode: "a", pages: [1, 2], box: { w: 1.5 }, id: "doc_00ff", maybe: null })).toEqual([]);
    expect(paths(schema, { mode: "c" })).toEqual(['arguments.mode must be one of "a", "b"']);
    expect(paths(schema, { pages: [] })).toEqual(["arguments.pages must have at least 1 items"]);
    expect(paths(schema, { pages: [1, 2.5, 0] })).toEqual(["arguments.pages[1] must be integer", "arguments.pages[2] must be at least 1"]);
    expect(paths(schema, { box: {} })).toEqual(["arguments.box.w is required"]);
    expect(paths(schema, { id: "doc_zz" })).toEqual(["arguments.id must match ^doc_[0-9a-f]{4}$"]);
    expect(paths(schema, { maybe: 3 })).toEqual(["arguments.maybe must be string or null"]);
  });

  it("stops at a reasonable depth and error count", () => {
    let deep: Record<string, unknown> = { type: "object", properties: {} };
    const root = deep;
    for (let i = 0; i < 20; i++) {
      const next = { type: "object", properties: {} };
      (deep.properties as Record<string, unknown>).x = next;
      deep = next;
    }
    let v: Record<string, unknown> = {};
    const args = v;
    for (let i = 0; i < 20; i++) v = (v.x = {}) as Record<string, unknown>;
    expect(() => validateToolArgs(root, args)).not.toThrow();
    const many = { type: "object", additionalProperties: false };
    expect(validateToolArgs(many, Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, i])))).toHaveLength(20);
  });
});
