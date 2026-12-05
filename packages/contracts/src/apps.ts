// The app registry (FC3): the `fruit-app.yaml` manifest every Fruit.work app ships, its
// validator, and the registry's wire types.
//
// An app's CI turns its fruit-app.yaml into JSON, validates it with `validateAppManifest`, and on
// deploy registers it with `PUT /v1/admin/apps/{appId}/manifest`, which only the app's deploy
// identity may call. Core validates again with the same function; a manifest that fails is
// refused (422 with every error) and never shown. Zero-dependency on purpose: the validator runs in
// workers, the console, CI and the release's consumer check alike.

/** This contracts release (package.json `version`; the release workflow checks they agree). */
export const CONTRACTS_VERSION = "0.5.0";

/** The manifest format this contracts release understands. */
export const APP_MANIFEST_VERSION = 1;

export const APP_ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
/** What a URL or worker-name template may contain besides literal text. */
export const APP_TEMPLATE_VARS = ["env", "docId", "orgId"] as const;
export type AppTemplateVar = (typeof APP_TEMPLATE_VARS)[number];

export const APP_LIMITS = {
  name: 60,
  icon: 16,
  fileTypes: 20,
  extensions: 10,
  pages: 10,
  pageTitle: 40,
  permissions: 30,
  prices: 30,
  url: 300,
  jobOperations: 50,
  jobInputs: 50,
} as const;

export type AppExecutor = "cloud" | "session";
export type AppPreview = "thumbnail" | "text" | "none";

/** Where a job's result goes (FC4): the next version of its one input, new documents beside the first, or files kept a day. */
export type AppJobOutput = "version" | "document" | "files";
export const APP_JOB_OUTPUTS: readonly AppJobOutput[] = ["version", "document", "files"];
export const APP_JOB_OPERATION_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** One operation an app's runner performs on stored documents (FC4's generic jobs-worker). */
export interface AppJobOperation {
  /** `ocr`, `merge`: what `POST /jobs {app, operation}` names. */
  name: string;
  /** How many documents it takes, in order (1 to 50). */
  inputs: { min: number; max: number };
  /** The outputs it allows; the first is the default. `version` needs exactly one input. */
  outputs: AppJobOutput[];
}

export interface AppFileType {
  mime: string;
  /** Without the dot, lower case: `pdf`. */
  extensions: string[];
  /** The app offers itself in the drive's Open with for this type. */
  opens: boolean;
  /** How the drive previews the type for this app. */
  preview: AppPreview;
}

export interface AppPage {
  /** Stable id: `envelopes`. */
  id: string;
  /** The console's nav label. */
  title: string;
  /** An https URL template (`{env}`, `{orgId}`). */
  url: string;
}

export interface AppManifest {
  manifestVersion: 1;
  id: string;
  name: string;
  fruit: { icon: string; color: string };
  fileTypes: AppFileType[];
  routes: {
    /** Where a document opens: an https URL template with `{docId}` (and `{env}`, `{orgId}`). */
    editor?: string;
    pages: AppPage[];
  };
  /** Worker names per environment (`fruit-pdf-app-worker-{env}`). A declared binding the edge does not have marks the app unavailable. */
  bindings: { app?: string; runner?: string };
  tools?: { catalog: string; executors: AppExecutor[] };
  /** The jobs its runner (`bindings.runner`) takes (FC4). */
  jobs?: { operations: AppJobOperation[] };
  /** Credit prices per unit (FC8), non-negative integers. */
  prices?: Record<string, number>;
  permissions?: string[];
}

export interface AppManifestError {
  /** Where in the manifest: `fileTypes[0].mime`. */
  path: string;
  message: string;
}

export type AppManifestResult = { ok: true; manifest: AppManifest } | { ok: false; errors: AppManifestError[] };

export type AppStatus = "available" | "unavailable" | "refused";

/** One app as the launcher, the nav and Open with see it (`GET /v1/apps`). */
export interface PublicApp {
  id: string;
  name: string;
  fruit: { icon: string; color: string };
  status: AppStatus;
  /** Why it is unavailable, when it is. */
  reason: string | null;
  fileTypes: AppFileType[];
  /** Templates expanded for this environment (`{env}`), `{docId}` and `{orgId}` left in place. */
  routes: { editor: string | null; pages: AppPage[] };
  executors: AppExecutor[];
  /** The job operations its runner takes (FC4): what `POST /jobs {app, operation}` may name. */
  jobs: AppJobOperation[];
  contractsVersion: string;
  manifestHash: string;
  updatedAt: string;
}

/** `GET /v1/apps/{appId}`: the public view plus the manifest itself. */
export interface PublicAppDetail extends PublicApp {
  manifest: AppManifest;
}

/** One app's state in one org (`GET /v1/organizations/{org}/apps`). */
export interface PublicOrgApp {
  appId: string;
  name: string;
  status: AppStatus;
  /** Every available app is on in every org until an org admin turns it off. */
  enabled: boolean;
  updatedAt: string | null;
}

export interface OrgAppPatch {
  enabled: boolean;
}

/** The registration's answer. */
export interface AppRegistration {
  app: PublicApp;
  /** `false` when the manifest was the one already registered (same hash). */
  changed: boolean;
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const EXT_RE = /^[a-z0-9]{1,10}$/;
const PAGE_ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
const PERMISSION_RE = /^[a-z][a-z_]*(\.[a-z][a-z_]*)*$/;
const PRICE_KEY_RE = /^[a-z][a-zA-Z0-9]{0,40}$/;
const WORKER_RE = /^[a-z0-9-]{1,63}$/;
const TEMPLATE_VAR_RE = /\{([^{}]*)\}/g;
const KNOWN_KEYS = new Set(["manifestVersion", "id", "name", "fruit", "fileTypes", "routes", "bindings", "tools", "jobs", "prices", "permissions"]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Validate a manifest (the JSON form of fruit-app.yaml). Every error is reported, not the first. */
export function validateAppManifest(input: unknown): AppManifestResult {
  const errors: AppManifestError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  if (!isObject(input)) return { ok: false, errors: [{ path: "", message: "must be an object" }] };
  const m = input;

  for (const key of Object.keys(m)) if (!KNOWN_KEYS.has(key)) err(key, "is not a manifest field");
  if (m.manifestVersion !== APP_MANIFEST_VERSION) err("manifestVersion", `must be ${APP_MANIFEST_VERSION}`);
  if (typeof m.id !== "string" || !APP_ID_RE.test(m.id)) err("id", `must match ${APP_ID_RE.source}`);
  text(m.name, "name", APP_LIMITS.name, err);

  if (!isObject(m.fruit)) err("fruit", "must be an object with icon and color");
  else {
    text(m.fruit.icon, "fruit.icon", APP_LIMITS.icon, err);
    if (typeof m.fruit.color !== "string" || !COLOR_RE.test(m.fruit.color)) err("fruit.color", "must be #rrggbb");
  }

  if (!Array.isArray(m.fileTypes)) err("fileTypes", "must be an array");
  else {
    if (m.fileTypes.length > APP_LIMITS.fileTypes) err("fileTypes", `at most ${APP_LIMITS.fileTypes}`);
    const mimes = new Set<string>();
    m.fileTypes.forEach((ft, i) => {
      const p = `fileTypes[${i}]`;
      if (!isObject(ft)) {
        err(p, "must be an object");
        return;
      }
      if (typeof ft.mime !== "string" || !MIME_RE.test(ft.mime)) err(`${p}.mime`, "must be a media type (type/subtype, lower case)");
      else if (mimes.has(ft.mime)) err(`${p}.mime`, "is listed twice");
      else mimes.add(ft.mime);
      if (!Array.isArray(ft.extensions) || ft.extensions.length === 0 || ft.extensions.length > APP_LIMITS.extensions) {
        err(`${p}.extensions`, `must list 1 to ${APP_LIMITS.extensions} extensions`);
      } else ft.extensions.forEach((e, j) => (typeof e !== "string" || !EXT_RE.test(e)) && err(`${p}.extensions[${j}]`, "must be lower-case letters and digits, without the dot"));
      if (typeof ft.opens !== "boolean") err(`${p}.opens`, "must be true or false");
      if (!["thumbnail", "text", "none"].includes(ft.preview as string)) err(`${p}.preview`, "must be thumbnail, text or none");
    });
  }

  if (!isObject(m.routes)) err("routes", "must be an object");
  else {
    if (m.routes.editor !== undefined) template(m.routes.editor, "routes.editor", "url", err, ["docId"]);
    if (!Array.isArray(m.routes.pages)) err("routes.pages", "must be an array");
    else {
      if (m.routes.pages.length > APP_LIMITS.pages) err("routes.pages", `at most ${APP_LIMITS.pages}`);
      const ids = new Set<string>();
      m.routes.pages.forEach((pg, i) => {
        const p = `routes.pages[${i}]`;
        if (!isObject(pg)) {
          err(p, "must be an object");
          return;
        }
        if (typeof pg.id !== "string" || !PAGE_ID_RE.test(pg.id)) err(`${p}.id`, `must match ${PAGE_ID_RE.source}`);
        else if (ids.has(pg.id)) err(`${p}.id`, "is listed twice");
        else ids.add(pg.id);
        text(pg.title, `${p}.title`, APP_LIMITS.pageTitle, err);
        template(pg.url, `${p}.url`, "url", err);
      });
    }
    if (Array.isArray(m.fileTypes) && m.fileTypes.some((ft) => isObject(ft) && ft.opens === true) && m.routes.editor === undefined) {
      err("routes.editor", "is required when a file type opens in the app");
    }
  }

  if (!isObject(m.bindings)) err("bindings", "must be an object");
  else {
    for (const key of Object.keys(m.bindings)) if (key !== "app" && key !== "runner") err(`bindings.${key}`, "is not a binding (app, runner)");
    for (const key of ["app", "runner"] as const) if (m.bindings[key] !== undefined) template(m.bindings[key], `bindings.${key}`, "worker", err);
  }

  if (m.tools !== undefined) {
    if (!isObject(m.tools)) err("tools", "must be an object");
    else {
      template(m.tools.catalog, "tools.catalog", "url", err);
      if (!Array.isArray(m.tools.executors) || m.tools.executors.length === 0) err("tools.executors", "must list cloud and/or session");
      else m.tools.executors.forEach((x, i) => !["cloud", "session"].includes(x as string) && err(`tools.executors[${i}]`, "must be cloud or session"));
      if (Array.isArray(m.tools.executors) && m.tools.executors.includes("cloud") && (!isObject(m.bindings) || m.bindings.runner === undefined)) {
        err("bindings.runner", "is required for the cloud executor");
      }
    }
  }

  if (m.jobs !== undefined) {
    if (!isObject(m.jobs) || !Array.isArray(m.jobs.operations)) err("jobs", "must be an object with operations");
    else {
      const ops = m.jobs.operations;
      if (ops.length === 0 || ops.length > APP_LIMITS.jobOperations) err("jobs.operations", `must list 1 to ${APP_LIMITS.jobOperations} operations`);
      const names = new Set<string>();
      ops.forEach((op, i) => {
        const p = `jobs.operations[${i}]`;
        if (!isObject(op)) {
          err(p, "must be an object");
          return;
        }
        for (const key of Object.keys(op)) if (!["name", "inputs", "outputs"].includes(key)) err(`${p}.${key}`, "is not an operation field");
        if (typeof op.name !== "string" || !APP_JOB_OPERATION_RE.test(op.name)) err(`${p}.name`, `must match ${APP_JOB_OPERATION_RE.source}`);
        else if (names.has(op.name)) err(`${p}.name`, "is listed twice");
        else names.add(op.name);
        const range = op.inputs;
        const n = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= APP_LIMITS.jobInputs;
        const rangeOk = isObject(range) && n(range.min) && n(range.max) && (range.min as number) <= (range.max as number);
        if (!rangeOk) err(`${p}.inputs`, `must be {min, max} with 1 ≤ min ≤ max ≤ ${APP_LIMITS.jobInputs}`);
        if (!Array.isArray(op.outputs) || op.outputs.length === 0 || op.outputs.some((o) => !APP_JOB_OUTPUTS.includes(o as AppJobOutput)) || new Set(op.outputs).size !== op.outputs.length) {
          err(`${p}.outputs`, "must list version, document and/or files, each once");
        } else if (rangeOk && op.outputs.includes("version") && range.max !== 1) {
          err(`${p}.outputs`, "version needs exactly one input (inputs.max 1)");
        }
      });
      if (!isObject(m.bindings) || m.bindings.runner === undefined) err("bindings.runner", "is required when the app declares jobs");
    }
  }

  // FC5: cloud tools run as the app's `tool` job operation, on one document.
  if (isObject(m.tools) && Array.isArray(m.tools.executors) && m.tools.executors.includes("cloud")) {
    const ops = isObject(m.jobs) && Array.isArray(m.jobs.operations) ? m.jobs.operations : [];
    const tool = ops.find((op) => isObject(op) && op.name === "tool") as { inputs?: { min?: unknown; max?: unknown } } | undefined;
    if (!tool) err("jobs.operations", 'must declare the "tool" operation for the cloud executor');
    else if (!isObject(tool.inputs) || tool.inputs.min !== 1 || tool.inputs.max !== 1) err("jobs.operations", 'the "tool" operation takes exactly one input');
  }

  if (m.prices !== undefined) {
    if (!isObject(m.prices)) err("prices", "must be an object of unit → credits");
    else {
      const keys = Object.keys(m.prices);
      if (keys.length > APP_LIMITS.prices) err("prices", `at most ${APP_LIMITS.prices} units`);
      for (const k of keys) {
        if (!PRICE_KEY_RE.test(k)) err(`prices.${k}`, "unit names are camelCase");
        const v = m.prices[k];
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0) err(`prices.${k}`, "must be a non-negative integer");
      }
    }
  }

  if (m.permissions !== undefined) {
    if (!Array.isArray(m.permissions) || m.permissions.length > APP_LIMITS.permissions) err("permissions", `must be an array of at most ${APP_LIMITS.permissions}`);
    else m.permissions.forEach((x, i) => (typeof x !== "string" || !PERMISSION_RE.test(x)) && err(`permissions[${i}]`, "must be dotted lower-case words (files.read)"));
  }

  return errors.length ? { ok: false, errors } : { ok: true, manifest: m as unknown as AppManifest };
}

function text(v: unknown, path: string, max: number, err: (p: string, m: string) => void): void {
  if (typeof v !== "string" || v.trim() === "" || v.length > max || v !== v.trim()) err(path, `must be 1 to ${max} characters, no surrounding spaces`);
}

function template(v: unknown, path: string, kind: "url" | "worker", err: (p: string, m: string) => void, required: AppTemplateVar[] = []): void {
  if (typeof v !== "string" || v.length === 0 || v.length > APP_LIMITS.url) return err(path, `must be a template of at most ${APP_LIMITS.url} characters`);
  const vars = [...v.matchAll(TEMPLATE_VAR_RE)].map((x) => x[1]!);
  const unknown = vars.filter((x) => !(APP_TEMPLATE_VARS as readonly string[]).includes(x));
  if (unknown.length) return err(path, `unknown placeholder ${unknown.map((x) => `{${x}}`).join(", ")} (use ${APP_TEMPLATE_VARS.map((x) => `{${x}}`).join(", ")})`);
  for (const r of required) if (!vars.includes(r)) err(path, `must contain {${r}}`);
  const sample = expandAppTemplate(v, { env: "stage", docId: "doc_x", orgId: "org_x" });
  if (kind === "worker") {
    if (vars.some((x) => x !== "env") || !WORKER_RE.test(sample)) err(path, "must be a worker name (a-z, 0-9, -) with at most {env}");
    return;
  }
  // No URL global here (the package has no DOM or Node types): the shape is checked directly.
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]+)([/?#][^\s]*)?$/i.exec(sample);
  if (!m) return err(path, "must be an absolute URL");
  if (m[1]!.toLowerCase() !== "https") err(path, "must be https");
  if (m[2]!.includes("@")) err(path, "must not carry credentials");
  else if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(m[2]!)) err(path, "must name a host");
}

/** Fill a template's placeholders; those not given stay as they are. Values are URL-encoded except `env`. */
export function expandAppTemplate(template: string, values: Partial<Record<AppTemplateVar, string>>): string {
  return template.replace(TEMPLATE_VAR_RE, (whole, name: string) => {
    const v = values[name as AppTemplateVar];
    if (v === undefined) return whole;
    return name === "env" ? v : encodeURIComponent(v);
  });
}

/** The worker binding name the edge (`APP_`) or jobs-worker (`RUNNER_`) uses for an app: `APP_PDF`. */
export function appBindingName(kind: "app" | "runner", appId: string): string {
  return `${kind === "app" ? "APP" : "RUNNER"}_${appId.toUpperCase().replace(/-/g, "_")}`;
}

/** JSON with object keys sorted at every level: what `manifestHash` hashes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The apps whose manifests open a file of this media type, for the drive's Open with. */
export function appsOpening<T extends Pick<PublicApp, "status" | "fileTypes" | "routes">>(apps: T[], mime: string): T[] {
  return apps.filter((a) => a.status === "available" && a.routes.editor && a.fileTypes.some((ft) => ft.opens && ft.mime === mime));
}

/** The available apps that open a file by its name's extension (the drive keeps names, not types). */
export function appsOpeningFile<T extends Pick<PublicApp, "status" | "fileTypes" | "routes">>(apps: T[], fileName: string): T[] {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
  if (!ext) return [];
  return apps.filter((a) => a.status === "available" && a.routes.editor && a.fileTypes.some((ft) => ft.opens && ft.extensions.includes(ext)));
}

/** An app's job operation by name, if its manifest declares one. */
export function appJobOperation(manifest: Pick<AppManifest, "jobs">, name: string): AppJobOperation | null {
  return manifest.jobs?.operations.find((o) => o.name === name) ?? null;
}

