// An app's tool catalog (FC5): the tools it can run on a stored document, for the MCP gateway's
// tool_search / tool_call. The manifest's `tools.catalog` names where the app publishes it; the
// app's deploy identity uploads the same document to core on registration
// (PUT /v1/admin/apps/{appId}/catalog), because a Worker cannot fetch another Worker's workers.dev
// URL on the same account. Core validates it here and stores it with the app.
//
//   { "catalogVersion": 1, "app": "pdf", "tools": [{ name, readOnly, description, inputSchema }] }
//
// A tool runs as the app's `tool` job operation (options {tool, args}) when the manifest lists the
// cloud executor, or in the person's open editor (session, FC7). A read-only tool returns
// result.json; any other saves a new version, or a new document.

import type { AppExecutor } from "./apps.js";

export const TOOL_CATALOG_VERSION = 1;
/** The job operation an app's tools run as (its manifest's jobs.operations must declare it). */
export const APP_TOOL_OPERATION = "tool";
export const TOOL_CATALOG_MAX_TOOLS = 500;
/** The stored catalog, as JSON, at most this many bytes. */
export const TOOL_CATALOG_MAX_BYTES = 512 * 1024;
export const APP_TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

export interface AppTool {
  name: string;
  readOnly: boolean;
  description: string;
  /** A JSON Schema with `type: "object"`: the tool's arguments (the document is set by core). */
  inputSchema: Record<string, unknown>;
}

export interface ToolCatalog {
  catalogVersion: 1;
  app: string;
  tools: AppTool[];
}

/** One tool as tool_search shows it: which app has it and where it can run. */
export interface ToolEntry extends AppTool {
  app: string;
  executors: Array<AppExecutor | "core">;
}

export interface ToolCatalogError {
  path: string;
  message: string;
}

export type ToolCatalogResult = { ok: true; catalog: ToolCatalog } | { ok: false; errors: ToolCatalogError[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every error with its path (not only the first); a valid catalog comes back with only the known keys. */
export function validateToolCatalog(input: unknown, appId?: string): ToolCatalogResult {
  const errors: ToolCatalogError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  if (!isObject(input)) return { ok: false, errors: [{ path: "", message: "must be an object" }] };
  for (const k of Object.keys(input)) if (!["catalogVersion", "app", "tools"].includes(k)) err(k, "is not a catalog field");
  if (input.catalogVersion !== TOOL_CATALOG_VERSION) err("catalogVersion", `must be ${TOOL_CATALOG_VERSION}`);
  if (typeof input.app !== "string" || !/^[a-z][a-z0-9-]{1,30}$/.test(input.app)) err("app", "must be an app id");
  else if (appId !== undefined && input.app !== appId) err("app", `must be ${appId}, the app this catalog belongs to`);
  if (!Array.isArray(input.tools) || input.tools.length === 0) err("tools", "must list at least one tool");
  else if (input.tools.length > TOOL_CATALOG_MAX_TOOLS) err("tools", `at most ${TOOL_CATALOG_MAX_TOOLS} tools`);
  else {
    const seen = new Set<string>();
    input.tools.forEach((t, i) => {
      const at = `tools[${i}]`;
      if (!isObject(t)) {
        err(at, "must be an object");
        return;
      }
      for (const k of Object.keys(t)) if (!["name", "readOnly", "description", "inputSchema"].includes(k)) err(`${at}.${k}`, "is not a tool field");
      if (typeof t.name !== "string" || !APP_TOOL_NAME_RE.test(t.name)) err(`${at}.name`, "must be lower_snake_case, at most 64 characters");
      else if (seen.has(t.name)) err(`${at}.name`, `${t.name} is listed twice`);
      else seen.add(t.name);
      if (typeof t.readOnly !== "boolean") err(`${at}.readOnly`, "must be true or false");
      if (typeof t.description !== "string" || t.description.trim().length === 0 || t.description.length > 2000) err(`${at}.description`, "must be 1 to 2000 characters");
      if (!isObject(t.inputSchema) || t.inputSchema.type !== "object") err(`${at}.inputSchema`, 'must be a JSON Schema with type "object"');
    });
  }
  if (errors.length === 0 && JSON.stringify(input).length > TOOL_CATALOG_MAX_BYTES) err("", `must be at most ${TOOL_CATALOG_MAX_BYTES} bytes as JSON`);
  if (errors.length) return { ok: false, errors };
  const tools = (input.tools as AppTool[]).map(({ name, readOnly, description, inputSchema }) => ({ name, readOnly, description, inputSchema }));
  return { ok: true, catalog: { catalogVersion: 1, app: input.app as string, tools } };
}

/**
 * The entries that best match a query: every word counts, a name match most; ties by app then
 * name. An empty query matches nothing (tool_search lists names instead).
 */
export function searchToolEntries<T extends Pick<ToolEntry, "app" | "name" | "description">>(entries: T[], query: string, limit: number): T[] {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  return entries
    .map((t) => {
      const name = t.name.toLowerCase();
      const text = t.description.toLowerCase();
      const score = words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0);
      return { t, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.t.app.localeCompare(b.t.app) || a.t.name.localeCompare(b.t.name))
    .slice(0, limit)
    .map((x) => x.t);
}

// ── Arguments against a tool's inputSchema (FC7) ───────────────────────────────────────────────

/** How deep validateToolArgs follows nested objects and arrays. */
const ARGS_MAX_DEPTH = 8;

/** "1 character", "3 characters". */
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * Check a tool call's arguments against its inputSchema before anything runs it (FC7: before a
 * relay to the person's tab; the cloud runner also checks). The JSON Schema subset catalogs use:
 * type (object, array, string, number, integer, boolean, null, or a list of them), properties,
 * required, additionalProperties: false, items, enum, const, minimum, maximum, minLength,
 * maxLength, minItems, maxItems, pattern. Other keywords are ignored. Returns every error with
 * its path (empty when valid).
 */
export function validateToolArgs(schema: Record<string, unknown>, args: unknown): ToolCatalogError[] {
  const errors: ToolCatalogError[] = [];
  check(schema, args, "arguments", 0, errors);
  return errors.slice(0, 20);
}

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function check(schema: unknown, v: unknown, path: string, depth: number, errors: ToolCatalogError[]): void {
  if (!isObject(schema) || depth > ARGS_MAX_DEPTH) return;
  const err = (message: string): void => {
    errors.push({ path, message });
  };
  if (schema.type !== undefined) {
    const types = (Array.isArray(schema.type) ? schema.type : [schema.type]) as unknown[];
    const t = typeOf(v);
    const fits = types.some((x) => x === t || (x === "number" && t === "integer"));
    if (!fits) {
      err(`must be ${types.join(" or ")}`);
      return;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) err(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`);
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(v)) err(`must be ${JSON.stringify(schema.const)}`);
  if (typeof v === "number") {
    if (typeof schema.minimum === "number" && v < schema.minimum) err(`must be at least ${schema.minimum}`);
    if (typeof schema.maximum === "number" && v > schema.maximum) err(`must be at most ${schema.maximum}`);
  }
  if (typeof v === "string") {
    if (typeof schema.minLength === "number" && v.length < schema.minLength) err(`must be at least ${count(schema.minLength, "character")}`);
    if (typeof schema.maxLength === "number" && v.length > schema.maxLength) err(`must be at most ${count(schema.maxLength, "character")}`);
    if (typeof schema.pattern === "string") {
      let re: RegExp | null = null;
      try {
        re = new RegExp(schema.pattern, "u");
      } catch {
        re = null;
      }
      if (re && !re.test(v)) err(`must match ${schema.pattern}`);
    }
  }
  if (Array.isArray(v)) {
    if (typeof schema.minItems === "number" && v.length < schema.minItems) err(`must have at least ${count(schema.minItems, "item")}`);
    if (typeof schema.maxItems === "number" && v.length > schema.maxItems) err(`must have at most ${count(schema.maxItems, "item")}`);
    if (isObject(schema.items)) v.forEach((x, i) => check(schema.items, x, `${path}[${i}]`, depth + 1, errors));
  }
  if (isObject(v)) {
    const props = isObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) for (const k of schema.required) if (typeof k === "string" && !(k in v)) errors.push({ path: `${path}.${k}`, message: "is required" });
    for (const [k, x] of Object.entries(v)) {
      if (k in props) check(props[k], x, `${path}.${k}`, depth + 1, errors);
      else if (schema.additionalProperties === false) errors.push({ path: `${path}.${k}`, message: "is not an argument of this tool" });
      else if (isObject(schema.additionalProperties)) check(schema.additionalProperties, x, `${path}.${k}`, depth + 1, errors);
    }
  }
}
