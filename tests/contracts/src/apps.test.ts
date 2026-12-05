import {
  APP_MANIFEST_VERSION,
  appBindingName,
  appJobOperation,
  appsOpening,
  appsOpeningFile,
  canonicalJson,
  expandAppTemplate,
  validateAppManifest,
  type AppManifest,
  type PublicApp,
} from "@fruit/contracts/apps";
import * as all from "@fruit/contracts";

/** tooling/e2e/fixtures/sample-app.json, the manifest the stage suite registers (apps-stage.mjs). */
const sample = (): AppManifest => ({
  manifestVersion: 1,
  id: "sample",
  name: "Sample",
  fruit: { icon: "🍐", color: "#84cc16" },
  fileTypes: [{ mime: "text/plain", extensions: ["txt"], opens: true, preview: "text" }],
  routes: {
    editor: "https://fruit-core-site-{env}.fruitwork.workers.dev/sample/edit?doc={docId}&org={orgId}",
    pages: [{ id: "about", title: "About Sample", url: "https://fruit-core-site-{env}.fruitwork.workers.dev/sample/" }],
  },
  bindings: { runner: "fruit-core-stub-runner-worker-{env}" },
  tools: { catalog: "https://fruit-core-site-{env}.fruitwork.workers.dev/sample/tools.json", executors: ["cloud"] },
  permissions: ["files.read"],
  jobs: {
    operations: [
      { name: "echo", inputs: { min: 1, max: 1 }, outputs: ["version", "document"] },
      { name: "copies", inputs: { min: 1, max: 5 }, outputs: ["document"] },
      { name: "stats", inputs: { min: 1, max: 50 }, outputs: ["files"] },
      { name: "fail", inputs: { min: 1, max: 1 }, outputs: ["files"] },
      { name: "tool", inputs: { min: 1, max: 1 }, outputs: ["files", "version", "document"] },
    ],
  },
});

/** The PDF app's manifest as design §2.3 describes it (fruit-pdf ships the real one, FP2). */
const pdf = (): AppManifest => ({
  manifestVersion: 1,
  id: "pdf",
  name: "Fruit PDF",
  fruit: { icon: "🍑", color: "#e11d48" },
  fileTypes: [{ mime: "application/pdf", extensions: ["pdf"], opens: true, preview: "thumbnail" }],
  routes: {
    editor: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/edit/{docId}?org={orgId}",
    pages: [
      { id: "envelopes", title: "Envelopes", url: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/envelopes?org={orgId}" },
      { id: "tools", title: "Tools", url: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/tools?org={orgId}" },
    ],
  },
  bindings: { app: "fruit-pdf-app-worker-{env}", runner: "fruit-pdf-runner-worker-{env}" },
  tools: { catalog: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/tools.json", executors: ["cloud", "session"] },
  prices: { runnerSecond: 1, ocrPage: 2 },
  permissions: ["files.read", "files.write", "jobs.run"],
  jobs: { operations: [{ name: "tool", inputs: { min: 1, max: 1 }, outputs: ["files", "version", "document"] }] },
});

const errorsOf = (m: unknown) => {
  const r = validateAppManifest(m);
  return r.ok ? [] : r.errors.map((e) => e.path);
};

describe("app manifest contract (FC3)", () => {
  it("accepts the sample and the PDF app's manifest", () => {
    expect(validateAppManifest(sample()).ok).toBe(true);
    expect(validateAppManifest(pdf()).ok).toBe(true);
    expect(APP_MANIFEST_VERSION).toBe(1);
  });

  it("reports every error with its path, not only the first", () => {
    const bad = { ...pdf(), id: "PDF!", name: "", fruit: { icon: "🍑", color: "red" }, extra: 1 };
    expect(errorsOf(bad).sort()).toEqual(["extra", "fruit.color", "id", "name"]);
    expect(errorsOf(null)).toEqual([""]);
    expect(errorsOf({ ...pdf(), manifestVersion: 2 })).toEqual(["manifestVersion"]);
  });

  it("checks file types: media type, extensions, duplicates", () => {
    const m = pdf();
    m.fileTypes = [
      { mime: "application/pdf", extensions: [".pdf"], opens: true, preview: "thumbnail" },
      { mime: "application/pdf", extensions: ["pdf"], opens: true, preview: "big" as never },
      { mime: "PDF", extensions: [], opens: "yes" as never, preview: "none" },
    ];
    expect(errorsOf(m).sort()).toEqual([
      "fileTypes[0].extensions[0]",
      "fileTypes[1].mime",
      "fileTypes[1].preview",
      "fileTypes[2].extensions",
      "fileTypes[2].mime",
      "fileTypes[2].opens",
    ]);
  });

  it("checks templates: https, known placeholders, {docId} in the editor, worker names", () => {
    const m = pdf();
    m.routes.editor = "http://fruit-pdf-web-{env}.fruitwork.workers.dev/edit/{doc}";
    m.routes.pages[0]!.url = "https://user:pw@example.com/{env}";
    m.bindings = { app: "Fruit PDF {env}", runner: "fruit-pdf-runner-{docId}" };
    expect(errorsOf(m).sort()).toEqual(["bindings.app", "bindings.runner", "routes.editor", "routes.pages[0].url"]);
    const noDoc = pdf();
    noDoc.routes.editor = "https://fruit-pdf-web-{env}.fruitwork.workers.dev/edit";
    expect(errorsOf(noDoc)).toEqual(["routes.editor"]);
  });

  it("ties features together: an opening type needs an editor, the cloud executor a runner and the tool operation", () => {
    const m = pdf();
    delete m.routes.editor;
    m.bindings = {};
    // bindings.runner twice: once for the cloud executor, once for the jobs it declares.
    expect(errorsOf(m).sort()).toEqual(["bindings.runner", "bindings.runner", "routes.editor"]);
    const noOp = pdf();
    delete noOp.jobs;
    expect(errorsOf(noOp)).toEqual(["jobs.operations"]);
    const wide = pdf();
    wide.jobs = { operations: [{ name: "tool", inputs: { min: 1, max: 2 }, outputs: ["files"] }] };
    expect(errorsOf(wide)).toEqual(["jobs.operations"]);
    const sessionOnly = pdf();
    sessionOnly.tools = { catalog: sessionOnly.tools!.catalog, executors: ["session"] };
    delete sessionOnly.jobs;
    expect(errorsOf(sessionOnly)).toEqual([]);
  });

  it("checks prices and permissions", () => {
    const m = pdf();
    m.prices = { runnerSecond: -1, "ocr-page": 2, half: 0.5 };
    m.permissions = ["files.read", "Files.Write"];
    expect(errorsOf(m).sort()).toEqual(["permissions[1]", "prices.half", "prices.ocr-page", "prices.runnerSecond"]);
  });

  it("expands templates, encoding values but not the environment", () => {
    expect(expandAppTemplate("https://x-{env}.dev/edit/{docId}?org={orgId}", { env: "stage", docId: "doc 1", orgId: "org/2" })).toBe(
      "https://x-stage.dev/edit/doc%201?org=org%2F2",
    );
    expect(expandAppTemplate("https://x-{env}.dev/edit/{docId}", { env: "prod" })).toBe("https://x-prod.dev/edit/{docId}");
  });

  it("names bindings and hashes canonical JSON independent of key order", () => {
    expect(appBindingName("app", "pdf")).toBe("APP_PDF");
    expect(appBindingName("runner", "photo-craft")).toBe("RUNNER_PHOTO_CRAFT");
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: undefined, e: "x" }] })).toBe('{"a":[{"d":2,"e":"x"}],"b":1}');
    expect(canonicalJson(pdf())).toBe(canonicalJson(JSON.parse(JSON.stringify(pdf()))));
  });

  it("finds the available apps that open a type", () => {
    const view = (id: string, status: PublicApp["status"], mime: string, opens: boolean, editor: string | null) =>
      ({ id, status, fileTypes: [{ mime, extensions: [mime === "application/pdf" ? "pdf" : "x"], opens, preview: "none" }], routes: { editor, pages: [] } }) as unknown as PublicApp;
    const apps = [
      view("a", "available", "application/pdf", true, "https://a/{docId}"),
      view("b", "unavailable", "application/pdf", true, "https://b/{docId}"),
      view("c", "available", "application/pdf", false, "https://c/{docId}"),
      view("d", "available", "text/plain", true, "https://d/{docId}"),
      view("e", "available", "application/pdf", true, null),
    ];
    expect(appsOpening(apps, "application/pdf").map((a) => a.id)).toEqual(["a"]);
    expect(appsOpeningFile(apps, "Contract.PDF").map((a) => a.id)).toEqual(["a"]);
    expect(appsOpeningFile(apps, "notes.txt")).toEqual([]);
    expect(appsOpeningFile(apps, "README")).toEqual([]);
  });

  it("checks the jobs catalog (FC4): names, input ranges, outputs, and a runner to run them", () => {
    const op = (o: Record<string, unknown>) => ({ ...sample(), tools: undefined, jobs: { operations: [{ name: "echo", inputs: { min: 1, max: 1 }, outputs: ["version"], ...o }] } });
    expect(errorsOf(op({}))).toEqual([]);
    expect(errorsOf(op({ name: "Echo" }))).toEqual(["jobs.operations[0].name"]);
    expect(errorsOf(op({ inputs: { min: 2, max: 1 } }))).toEqual(["jobs.operations[0].inputs"]);
    expect(errorsOf(op({ inputs: { min: 1, max: 51 } }))).toEqual(["jobs.operations[0].inputs"]);
    expect(errorsOf(op({ outputs: [] }))).toEqual(["jobs.operations[0].outputs"]);
    expect(errorsOf(op({ outputs: ["files", "files"] }))).toEqual(["jobs.operations[0].outputs"]);
    expect(errorsOf(op({ outputs: ["pdf"] }))).toEqual(["jobs.operations[0].outputs"]);
    expect(errorsOf(op({ inputs: { min: 1, max: 2 } }))).toEqual(["jobs.operations[0].outputs"]); // version needs one input
    expect(errorsOf(op({ extra: true }))).toEqual(["jobs.operations[0].extra"]);
    const twice = { ...sample(), tools: undefined, jobs: { operations: [sample().jobs!.operations[0], sample().jobs!.operations[0]] } };
    expect(errorsOf(twice)).toEqual(["jobs.operations[1].name"]);
    expect(errorsOf({ ...sample(), tools: undefined, jobs: { operations: [] } })).toEqual(["jobs.operations"]);
    expect(errorsOf({ ...sample(), tools: undefined, jobs: [] })).toEqual(["jobs"]);
    expect(errorsOf({ ...sample(), bindings: {} })).toEqual(["bindings.runner", "bindings.runner"]);
    expect(appJobOperation(sample(), "copies")).toEqual({ name: "copies", inputs: { min: 1, max: 5 }, outputs: ["document"] });
    expect(appJobOperation(sample(), "nope")).toBeNull();
    expect(appJobOperation(pdf(), "ocr")).toBeNull();
  });

  it("is re-exported from the package root", () => {
    expect(all.validateAppManifest).toBe(validateAppManifest);
    expect(all.RUNNER_PROTOCOL).toBe(1);
  });
});
