import { APP_TOOL_OPERATION, searchToolEntries, validateToolArgs, type ToolEntry } from "@fruit/contracts/tools";
import { SESSION_CALL_MAX_TIMEOUT_MS, SESSION_CALL_TIMEOUT_MS } from "@fruit/contracts/review";
import type { Principal } from "./auth.js";
import { PlatformError, type Platform } from "./platform.js";

// The compact tool surface (PW7): the drive's tools for finding, reading, sharing and commenting
// on stored documents, plus tool_search / tool_call over the apps' tool catalogs. Each one is a
// thin call to the worker that owns the data, as the session's principal; MCP adds no access.
// (sign_request and pdf_run are fruit-pdf's: they come back as app tools through the registry.)
//
// Tools that change who can see a document (doc_share) need a confirmation: the first call
// answers confirmation_required with a token, and the same call repeated with
// `confirmation` set to it goes ahead (single use, five minutes, this principal only).

export interface ToolContext {
  principal: Principal;
  platform: Platform;
  /** The apps' tools this principal's org can use (catalogs.ts, FC5). */
  appTools(): Promise<ToolEntry[]>;
}

export class ToolInputError extends Error {}

type Args = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  /** Whether this call needs a confirmation first. */
  needsConfirmation?: (args: Args) => boolean;
  /** Only for a person signed in with OAuth (an API key has no email to send from). */
  personOnly?: boolean;
  run(ctx: ToolContext, args: Args): Promise<Record<string, unknown>>;
}

// ── argument checks ──────────────────────────────────────────────────────────

const ID = (kind: string) => new RegExp(`^${kind}_[0-9a-f]{32}$`);
const EMAIL = /^[^\s@]{1,200}@[^\s@]{1,200}\.[^\s@]{1,63}$/;

function str(args: Args, key: string, max: number, opts: { optional?: boolean; min?: number } = {}): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    throw new ToolInputError(`${key} is required`);
  }
  if (typeof v !== "string") throw new ToolInputError(`${key} must be a string`);
  const s = v.trim();
  if (s.length < (opts.min ?? 1) || s.length > max) throw new ToolInputError(`${key} must be ${opts.min ?? 1} to ${max} characters`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) throw new ToolInputError(`${key} has control characters`);
  return s;
}

function id(args: Args, key: string, kind: string, optional = false): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new ToolInputError(`${key} is required`);
  }
  if (typeof v !== "string" || !ID(kind).test(v)) throw new ToolInputError(`${key} must be an id like ${kind}_<32 hex>`);
  return v;
}

function int(args: Args, key: string, min: number, max: number, fallback?: number): number {
  const v = args[key];
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw new ToolInputError(`${key} is required`);
  }
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new ToolInputError(`${key} must be a whole number from ${min} to ${max}`);
  return v;
}

function oneOf<T extends string>(args: Args, key: string, values: readonly T[], fallback?: T): T {
  const v = args[key];
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw new ToolInputError(`${key} is required`);
  }
  if (typeof v !== "string" || !values.includes(v as T)) throw new ToolInputError(`${key} must be one of: ${values.join(", ")}`);
  return v as T;
}

// ── what the tools return ────────────────────────────────────────────────────

interface Doc {
  id: string;
  name: string;
  folderId: string | null;
  currentVersion: number;
  pageCount: number | null;
  size: number;
  updatedAt: string;
}

const doc = (d: Doc) => ({ id: d.id, name: d.name, folderId: d.folderId, currentVersion: d.currentVersion, pageCount: d.pageCount, size: d.size, updatedAt: d.updatedAt });

const TEXT_MAX = 20_000;

/** A version's extracted text ({pages: [{page, text}]}), joined and capped. */
function joinText(raw: unknown): { text: string; truncated: boolean } | null {
  const pages = (raw as { pages?: Array<{ page?: unknown; text?: unknown }> })?.pages;
  if (!Array.isArray(pages)) return null;
  const all = pages
    .filter((p) => typeof p?.text === "string")
    .map((p) => `[page ${String(p.page)}]\n${p.text as string}`)
    .join("\n\n");
  return { text: all.slice(0, TEXT_MAX), truncated: all.length > TEXT_MAX };
}

const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const confirmationProp = { confirmation: { type: "string", description: "The token from a confirmation_required answer, to go ahead with exactly the same call." } };

export const TOOLS: Tool[] = [
  {
    name: "drive_search",
    title: "Search documents",
    description: "Find documents in the organization's drive whose name contains the query (case-insensitive), most recently changed first.",
    inputSchema: object({ query: { type: "string", minLength: 1, maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 25, default: 10 } }, ["query"]),
    annotations: RO,
    async run({ platform }, args) {
      const q = str(args, "query", 200)!;
      const limit = int(args, "limit", 1, 25, 10);
      const data = await platform.json<{ documents: Doc[] }>("files", "GET", `/documents?q=${encodeURIComponent(q)}&limit=${limit}`);
      return { documents: data.documents.map(doc) };
    },
  },
  {
    name: "drive_list",
    title: "List a folder",
    description: "List the folders and documents in a folder of the drive, or at the top level when folderId is left out.",
    inputSchema: object({ folderId: { type: "string", pattern: "^fld_[0-9a-f]{32}$" } }),
    annotations: RO,
    async run({ platform }, args) {
      const folder = id(args, "folderId", "fld", true);
      const data = await platform.json<{ folders: Array<{ id: string; name: string }>; documents: Doc[] }>("files", "GET", folder ? `/folders/${folder}` : "/folders");
      return { folders: (data.folders ?? []).map((f) => ({ id: f.id, name: f.name })), documents: (data.documents ?? []).map(doc) };
    },
  },
  {
    name: "doc_get",
    title: "Get a document",
    description: "A document's details; with includeText, the text of its current version by page (up to 20,000 characters) when the text has been extracted.",
    inputSchema: object({ documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" }, includeText: { type: "boolean", default: false } }, ["documentId"]),
    annotations: RO,
    async run({ platform }, args) {
      const docId = id(args, "documentId", "doc")!;
      const d = (await platform.json<{ document: Doc }>("files", "GET", `/documents/${docId}`)).document;
      const out: Record<string, unknown> = { document: doc(d) };
      if (args.includeText === true) {
        try {
          out.text = joinText(await platform.json("files", "GET", `/documents/${docId}/versions/${d.currentVersion}/text`)) ?? null;
        } catch (e) {
          if (!(e instanceof PlatformError && e.status === 404)) throw e;
          out.text = null;
          out.textNote = "No text has been extracted for this version yet (it is extracted when the document is opened in the editor, or by a text job).";
        }
      }
      return out;
    },
  },
  {
    name: "doc_ask",
    title: "Ask documents",
    description:
      "Ask a question of up to 20 documents (or, with no documentIds, the recent ones the caller may read) and get an answer drawn only from them, with a citation (document and page) for each claim. Counts against the organization's daily questions. Documents without extracted text are listed in withoutText.",
    inputSchema: object(
      {
        question: { type: "string", minLength: 1, maxLength: 1000 },
        documentIds: { type: "array", items: { type: "string", pattern: "^doc_[0-9a-f]{32}$" }, minItems: 1, maxItems: 20 },
      },
      ["question"],
    ),
    annotations: RO,
    async run({ platform }, args) {
      const question = str(args, "question", 1000)!;
      const raw = args.documentIds;
      let documentIds: string[] | null = null;
      if (raw !== undefined) {
        if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20 || !raw.every((d) => typeof d === "string" && /^doc_[0-9a-f]{32}$/.test(d))) {
          throw new ToolInputError("documentIds must be 1 to 20 document ids like doc_<32 hex>");
        }
        documentIds = [...new Set(raw as string[])];
      }
      const data = await platform.json<{ answer: string; citations: unknown[]; withoutText?: unknown[] }>("ai", "POST", "/ask", { question, documentIds });
      return { answer: data.answer, citations: data.citations, withoutText: data.withoutText ?? [] };
    },
  },
  {
    name: "doc_versions",
    title: "List versions",
    description: "A document's versions, newest first: who made each, when, and whether it was a restore.",
    inputSchema: object({ documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" } }, ["documentId"]),
    annotations: RO,
    async run({ platform }, args) {
      const docId = id(args, "documentId", "doc")!;
      const data = await platform.json<{ versions: Array<Record<string, unknown>> }>("files", "GET", `/documents/${docId}/versions`);
      return { versions: data.versions.map((v) => ({ version: v.version, size: v.size, pageCount: v.pageCount, actorKind: v.actorKind, restoredFrom: v.restoredFrom, createdAt: v.createdAt })) };
    },
  },
  {
    name: "doc_share",
    title: "Share a document",
    description: "Share a document with someone by email as viewer, commenter or editor. They get an email. Needs a confirmation.",
    inputSchema: object(
      { documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" }, email: { type: "string", format: "email" }, role: { type: "string", enum: ["viewer", "commenter", "editor"] }, ...confirmationProp },
      ["documentId", "email", "role"],
    ),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    needsConfirmation: () => true,
    async run({ platform }, args) {
      const docId = id(args, "documentId", "doc")!;
      const email = str(args, "email", 320)!.toLowerCase();
      if (!EMAIL.test(email)) throw new ToolInputError("email must be an email address");
      const role = oneOf(args, "role", ["viewer", "commenter", "editor"] as const);
      const data = await platform.json<{ grant: Record<string, unknown> }>("files", "POST", `/documents/${docId}/grants`, { email, role });
      return { shared: true, grant: { id: data.grant?.id, role: data.grant?.role, email } };
    },
  },
  {
    name: "comment_list",
    title: "List comments",
    description: "The comment threads on a document, with the page each is on and whether it is resolved.",
    inputSchema: object({ documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" } }, ["documentId"]),
    annotations: RO,
    async run({ platform }, args) {
      const docId = id(args, "documentId", "doc")!;
      const data = await platform.json<{ threads: Array<{ id: string; anchor: { page: number }; status: string; comments: Array<{ id: string; authorName: string | null; body: string; createdAt: string }> }> }>(
        "review",
        "GET",
        `/documents/${docId}/threads`,
      );
      return {
        threads: data.threads.map((t) => ({ id: t.id, page: t.anchor.page, status: t.status, comments: t.comments.map((c) => ({ id: c.id, author: c.authorName, body: c.body, createdAt: c.createdAt })) })),
      };
    },
  },
  {
    name: "comment_add",
    title: "Add a comment",
    description: "Start a comment thread on a page of a document, or reply to a thread with threadId.",
    inputSchema: object(
      { documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" }, page: { type: "integer", minimum: 1 }, text: { type: "string", minLength: 1, maxLength: 4000 }, threadId: { type: "string", pattern: "^thr_[0-9a-f]{32}$" } },
      ["documentId", "text"],
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run({ platform }, args) {
      const docId = id(args, "documentId", "doc")!;
      const text = str(args, "text", 4000)!;
      const thread = id(args, "threadId", "thr", true);
      if (thread) {
        const data = await platform.json<{ thread: { id: string } }>("review", "POST", `/threads/${thread}/comments`, { body: text });
        return { threadId: data.thread?.id ?? thread, replied: true };
      }
      const page = int(args, "page", 1, 100_000);
      // A pin in the page's top-left corner: an agent has no place on the page to point at.
      const data = await platform.json<{ thread: { id: string } }>("review", "POST", `/documents/${docId}/threads`, { anchor: { page, rect: [24, 24, 24, 24] }, body: text });
      return { threadId: data.thread.id, page };
    },
  },
  {
    name: "tool_search",
    title: "Find a tool",
    description:
      "Search every tool you can use here: the drive's (call those directly) and the tools Fruit.work's apps can run on a stored document (run those with tool_call). Each result names its app and where it runs (core, cloud, or session: the person's open editor). With a query, the best matches with their full input schema; without one, every tool's name.",
    inputSchema: object({ query: { type: "string", maxLength: 200 }, app: { type: "string", maxLength: 31 }, limit: { type: "integer", minimum: 1, maximum: 20 } }, []),
    annotations: RO,
    async run(ctx, args) {
      const query = str(args, "query", 200, { optional: true });
      const app = str(args, "app", 31, { optional: true });
      const all = [...coreToolEntries(), ...(await ctx.appTools())].filter((t) => !app || t.app === app);
      if (!query) return { count: all.length, tools: all.map((t) => ({ app: t.app, name: t.name, readOnly: t.readOnly, executors: t.executors })) };
      const limit = int(args, "limit", 1, 20, 8);
      return { tools: searchToolEntries(all, query, limit).map((t) => ({ app: t.app, name: t.name, readOnly: t.readOnly, executors: t.executors, description: t.description, inputSchema: t.inputSchema })) };
    },
  },
  {
    name: "tool_call",
    title: "Run an app tool",
    description:
      "Run one app tool from tool_search on a stored document, with arguments matching its inputSchema (the document is set for you). Name the app when two apps have a tool of that name. Where it runs: target \"session\" runs it in the person's own open editor tab for this document (the change appears there, with undo); \"cloud\" runs it as a job; \"auto\" (the default) uses the open tab when there is one and the cloud otherwise. In the cloud, a tool that changes the document saves a new version (the old one is kept), or a new document with output \"document\"; a read-only tool returns its result. Waits up to 20 seconds (30 in a tab); a longer cloud run returns the job, to poll with job_status.",
    inputSchema: object(
      {
        documentId: { type: "string", pattern: "^doc_[0-9a-f]{32}$" },
        name: { type: "string", maxLength: 64, description: "The tool's name from tool_search." },
        app: { type: "string", maxLength: 31, description: "The tool's app from tool_search (needed only when the name is in more than one app)." },
        arguments: { type: "object", description: "The tool's arguments, matching its inputSchema." },
        output: { type: "string", enum: ["version", "document"] },
        target: { type: "string", enum: ["auto", "session", "cloud"], description: "Where to run it (default auto: the person's open tab if any, else the cloud)." },
        // Pagewell's names, still accepted.
        tool: { type: "string", maxLength: 64, description: "Same as name." },
        args: { type: "object", description: "Same as arguments." },
      },
      ["documentId"],
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(ctx, args) {
      const documentId = id(args, "documentId", "doc")!;
      const name = args.name ?? args.tool;
      if (typeof name !== "string" || name.length === 0) throw new ToolInputError("name is required: a tool from tool_search");
      if (CORE_TOOL_NAMES.has(name)) throw new ToolInputError(`${name} is a drive tool: call it directly, not through tool_call`);
      const app = str(args, "app", 31, { optional: true });
      const matches = (await ctx.appTools()).filter((t) => t.name === name && (!app || t.app === app));
      if (matches.length === 0) throw new ToolInputError(`${app ? `${app} has no tool` : "no app here has a tool"} named ${name}; find one with tool_search`);
      if (matches.length > 1) throw new ToolInputError(`${name} is in more than one app (${matches.map((t) => t.app).join(", ")}): name the app`);
      const tool = matches[0]!;
      const toolArgs = args.arguments ?? args.args ?? {};
      if (typeof toolArgs !== "object" || toolArgs === null || Array.isArray(toolArgs) || JSON.stringify(toolArgs).length > 30_000) throw new ToolInputError("arguments must be an object (at most 30 KB)");
      const output = args.output === undefined ? undefined : oneOf(args, "output", ["version", "document"] as const);
      if (output && tool.readOnly) throw new ToolInputError(`${tool.name} only reads; output does not apply`);
      // The arguments must fit the tool's schema before anything runs it (FC7).
      const problems = validateToolArgs(tool.inputSchema, toolArgs);
      if (problems.length) throw new ToolInputError(`arguments do not fit ${tool.name}'s inputSchema: ${problems.map((p) => `${p.path} ${p.message}`).join("; ")}`);
      const target = args.target === undefined ? "auto" : oneOf(args, "target", ["auto", "session", "cloud"] as const);
      const inSession = tool.executors.includes("session");
      const inCloud = tool.executors.includes("cloud");
      if (target === "session" && !inSession) throw new ToolInputError(`${tool.app}'s ${tool.name} does not run in an editor tab; use target "cloud"`);
      if (target === "cloud" && !inCloud) throw new ToolInputError(`${tool.app}'s ${tool.name} runs only in the person's open editor; use target "session"`);
      if (output && target !== "cloud" && inSession && !inCloud) throw new ToolInputError("output applies to cloud runs only");
      // FC7: the person's own open tab (the live-session relay), unless the cloud was asked for.
      if (inSession && target !== "cloud" && !(target === "auto" && output)) {
        try {
          const relayed = await ctx.platform.json<{ result: unknown }>("review", "POST", `/internal/documents/${documentId}/session/relay`, {
            app: tool.app,
            tool: tool.name,
            args: toolArgs,
            readOnly: tool.readOnly,
            // A writing tool may ask the person first (a confirm card in the tab): give it the most time.
            timeoutMs: tool.readOnly ? SESSION_CALL_TIMEOUT_MS : SESSION_CALL_MAX_TIMEOUT_MS,
          });
          return { app: tool.app, tool: tool.name, executor: "session", result: clipResult(relayed.result) };
        } catch (e) {
          const session = e instanceof PlatformError ? (e.details.session as string | undefined) : undefined;
          // No tab open: auto falls back to the cloud; anything else (the tab failed, timed out or
          // closed) is the answer, since the tab may already have changed the document.
          if (!(session === "no_session" && target === "auto" && inCloud)) {
            if (session === "no_session") throw new PlatformError(409, "session_required", `Open this document in ${tool.app} first: ${tool.name} runs in your open editor tab`);
            if (session) throw new PlatformError(409, session, e instanceof Error ? e.message : "The tab could not run the tool");
            throw e;
          }
        }
      }
      if (!inCloud) throw new PlatformError(409, "session_required", `Open this document in ${tool.app} first: ${tool.name} runs in your open editor tab`);
      const created = await ctx.platform.json<{ job: { id: string } & Record<string, unknown> }>("jobs", "POST", "/jobs", {
        app: tool.app,
        operation: APP_TOOL_OPERATION,
        documentIds: [documentId],
        options: { tool: tool.name, args: toolArgs },
        output: tool.readOnly ? "files" : (output ?? "version"),
      });
      // Wait a little: most tools take a few seconds, and an answer beats a job id to poll.
      let job: Record<string, unknown> = created.job;
      for (let i = 0; i < TOOL_WAIT_POLLS && (job.status === "queued" || job.status === "running"); i++) {
        await new Promise((r) => setTimeout(r, TOOL_WAIT_MS));
        job = (await ctx.platform.json<{ job: Record<string, unknown> }>("jobs", "GET", `/jobs/${created.job.id}`)).job;
      }
      if (job.status !== "succeeded" || !tool.readOnly) return { app: tool.app, tool: tool.name, executor: "cloud", job };
      const result = await ctx.platform.json<unknown>("jobs", "GET", `/jobs/${created.job.id}/files/result.json`);
      return { app: tool.app, tool: tool.name, executor: "cloud", job, result: clipResult(result) };
    },
  },
  {
    name: "job_status",
    title: "Job status",
    description: "A job's status (queued, running, succeeded, failed, canceled) and, when it succeeded, the documents and versions it made.",
    inputSchema: object({ jobId: { type: "string", pattern: "^job_[0-9a-f]{32}$" } }, ["jobId"]),
    annotations: RO,
    async run({ platform }, args) {
      const jobId = id(args, "jobId", "job")!;
      const data = await platform.json<{ job: Record<string, unknown> }>("jobs", "GET", `/jobs/${jobId}`);
      return { job: data.job };
    },
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));


// ── app tools (FC5: the catalogs come from the app registry, catalogs.ts) ────────────────────

const TOOL_WAIT_POLLS = 20;
const TOOL_WAIT_MS = 1000;
const RESULT_MAX = 60_000;

/** The drive's own tools (not tool_search / tool_call themselves), as tool_search lists them. */
const COMPACT = new Set(["tool_search", "tool_call"]);
export const CORE_TOOL_NAMES = new Set(TOOLS.map((t) => t.name).filter((n) => !COMPACT.has(n)));

export function coreToolEntries(): ToolEntry[] {
  return TOOLS.filter((t) => !COMPACT.has(t.name)).map((t) => ({ app: "drive", executors: ["core"], name: t.name, readOnly: t.annotations.readOnlyHint, description: t.description, inputSchema: t.inputSchema }));
}

/** A tool's result for the agent, cut down when it is very large (the job keeps the whole file for a day). */
function clipResult(result: unknown): unknown {
  const text = JSON.stringify(result);
  return text.length <= RESULT_MAX ? result : { truncated: true, preview: text.slice(0, RESULT_MAX), note: "The full result is the job's result.json file, kept for a day." };
}
