import { APP_ID_RE, APP_JOB_OPERATION_RE, type AppJobOutput } from "@fruit/contracts/apps";
import { createSqlExecutor, type SqlExecutor } from "@saas/db/d1";
import { createEventsRepository } from "@saas/db/events";
import { createJobsRepository, type Job, type JobsRepository } from "@saas/db/jobs";
import type { Uuid } from "@saas/db/ids";
import { keyBelongsTo } from "@saas/shared/r2-keys";
import { audit } from "./audit.js";
import { DriveError, driveFor, type Actor, type Drive } from "./drive.js";
import type { Env } from "./env.js";
import { fail, invalid, methodNotAllowed, notFound, ok, readJson, unavailable } from "./http.js";
import { fromPublic, generateRequestId, newUuid, toPublic } from "./ids.js";
import { jobLimits } from "./limits.js";
import { jobCredits, type JobCredits } from "./credits.js";
import { boundRunners, runnerAvailable } from "./runner.js";
import { dispatch as dispatchToRunner } from "./dispatch.js";
import { lookupOperation, type AppLookup } from "./registry.js";
import { publicJob } from "./public.js";

// The jobs API (generic since FC4), behind api-edge (which authenticates and sets the actor
// headers), under /v1/organizations/{org}/jobs. A job names an app and one of the operations its
// manifest declares; the app's runner does the work. What a person may run is what the drive lets
// them do: inputs must be readable, a new version needs write on the document, new documents
// need write where they go, all asked of files-worker as that person. Every miss is the same 404.
//
//   POST /jobs                         {app, operation, documentIds, version?, options?, output?} → 202
//   GET  /jobs?documentId=             a document's jobs (read on it), or the caller's own
//   GET  /jobs/{job}                   one job (its creator, or whoever may read its document)
//   POST /jobs/{job}/cancel            the creator, while it is still queued
//   GET  /jobs/{job}/files/{name}      a `files` result, for a day
//   GET  /health                       which RUNNER_* bindings exist (the registry's availability)

const REQUEST_ID = /^[\w-]{1,128}$/;
const ORG_ROUTE = /^\/v1\/organizations\/([^/]+)\/jobs(\/.*)?$/;
const EMAIL = /^[^\s@]{1,200}@[^\s@]{1,200}$/;
/** An operation's options travel to the runner as they are, up to this much JSON. */
const OPTIONS_MAX_BYTES = 32 * 1024;

export interface RouteDeps {
  /** Hand a new job to whatever runs it (the JobRunner Durable Object in the Worker). */
  dispatch?: (orgId: Uuid, jobId: Uuid) => Promise<boolean>;
  /** The registry lookup (tests replace it). */
  lookup?: (executor: SqlExecutor, orgId: Uuid, appId: string, operation: string) => Promise<AppLookup>;
  /** Credits (FC8; tests replace it). */
  credits?: (executor: SqlExecutor, env: Env, requestId: string) => JobCredits;
}

function resolveActor(request: Request): Actor | null {
  const subjectId = request.headers.get("x-actor-subject-id");
  const subjectType = request.headers.get("x-actor-subject-type");
  if (!subjectId || !subjectType) return null;
  const email = request.headers.get("x-actor-email")?.trim().toLowerCase() ?? "";
  return { subjectId, subjectType, email: subjectType === "user" && EMAIL.test(email) ? email : null };
}

interface Ctx {
  env: Env;
  requestId: string;
  actor: Actor;
  orgId: Uuid;
  orgPublic: string;
  executor: SqlExecutor;
  repo: JobsRepository;
  drive: Drive;
  now: Date;
  deps: RouteDeps;
  events: ReturnType<typeof createEventsRepository>;
}

/** Can the caller see this job: they made it, or they may read every one of its documents. A
 *  job's results can be built from all its inputs, so reading one of them is not enough (FC10,
 *  OWASP). `seen` memoizes the drive's answers across the jobs of one request. */
async function visible(ctx: Ctx, job: Job, seen: Map<string, Promise<boolean>> = new Map()): Promise<boolean> {
  if (job.createdBy === ctx.actor.subjectId) return true;
  if (job.inputs.length === 0) return false;
  const can = (docId: string) => {
    let p = seen.get(docId);
    if (!p) {
      p = ctx.drive.access("document", toPublic("doc", docId)).then((a) => a !== null);
      seen.set(docId, p);
    }
    return p;
  };
  for (const input of job.inputs) if (!(await can(input.docId))) return false;
  return true;
}

async function createJob(ctx: Ctx, request: Request): Promise<Response> {
  const body = await readJson(request);
  const fields: Record<string, string[]> = {};
  const app = typeof body?.app === "string" && APP_ID_RE.test(body.app) ? body.app : null;
  const operation = typeof body?.operation === "string" && APP_JOB_OPERATION_RE.test(body.operation) ? body.operation : null;
  if (!app) fields.app = ["an app id (pdf)"];
  if (!operation) fields.operation = ["an operation the app's manifest declares"];
  const ids = Array.isArray(body?.documentIds) ? (body!.documentIds as unknown[]) : null;
  const docIds = ids?.map((d) => (typeof d === "string" ? fromPublic("doc", d) : null)) ?? null;
  if (!docIds || docIds.length === 0 || docIds.some((d) => !d)) fields.documentIds = ["document ids (doc_…)"];
  else if (new Set(docIds).size !== docIds.length) fields.documentIds = ["each document once"];
  const version = body?.version === undefined || body?.version === null ? null : body.version;
  if (version !== null && (!Number.isInteger(version) || (version as number) < 1 || (docIds?.length ?? 0) !== 1)) fields.version = ["a version number, for a single document"];
  const options = body?.options === undefined ? {} : body.options;
  if (!options || typeof options !== "object" || Array.isArray(options) || JSON.stringify(options).length > OPTIONS_MAX_BYTES) fields.options = [`an object of at most ${OPTIONS_MAX_BYTES} bytes`];
  if (Object.keys(fields).length || !app || !operation || !docIds) return invalid(ctx.requestId, fields);

  // The app and its operation come from the registry: what the manifest declares, nothing else.
  const found = await (ctx.deps.lookup ?? lookupOperation)(ctx.executor, ctx.orgId, app, operation);
  if (!found.ok) {
    if (found.reason === "disabled") return notFound(ctx.requestId);
    return invalid(ctx.requestId, found.reason === "no_app" ? { app: ["no such app"] } : { operation: [`not an operation of ${app}`] });
  }
  const op = found.operation;
  if (docIds.length < op.inputs.min || docIds.length > op.inputs.max) {
    return invalid(ctx.requestId, { documentIds: [op.inputs.min === op.inputs.max ? `exactly ${op.inputs.min}` : `${op.inputs.min} to ${op.inputs.max} documents`] });
  }
  let output: AppJobOutput = op.outputs[0]!;
  if (body?.output !== undefined) {
    if (!op.outputs.includes(body.output as AppJobOutput)) return invalid(ctx.requestId, { output: [op.outputs.join(" or ")] });
    output = body.output as AppJobOutput;
  }
  if (!runnerAvailable(ctx.env, app)) return fail("runner_unavailable", `${found.manifest.name} jobs are not available here`, 503, ctx.requestId);

  // Read every input, as the caller (a 404 when they may not), and fix the versions now. The
  // lookups that do not depend on each other run together (PW-106).
  const [docs, writeOnDoc, limits, active] = await Promise.all([
    Promise.all((docIds as Uuid[]).map((id) => ctx.drive.document(toPublic("doc", id)))),
    output === "version" ? ctx.drive.access("document", toPublic("doc", docIds[0]!)) : Promise.resolve(null),
    jobLimits(ctx.env, ctx.orgPublic, ctx.requestId),
    ctx.repo.activeCount(ctx.orgId),
  ]);
  const inputs = [];
  for (const [i, doc] of docs.entries()) {
    if (doc.deletedAt) return notFound(ctx.requestId);
    const v = version ?? doc.currentVersion;
    if ((v as number) > doc.currentVersion) return invalid(ctx.requestId, { version: [`at most ${doc.currentVersion}`] });
    inputs.push({ docId: (docIds as Uuid[])[i]!, version: v as number });
  }
  const firstFolder = docs[0]?.folderId ?? null;
  if (output === "version") {
    if (!writeOnDoc?.actions.includes("files.write")) return notFound(ctx.requestId);
  } else if (output === "document" && firstFolder) {
    const access = await ctx.drive.access("folder", firstFolder);
    if (!access?.actions.includes("files.write")) return notFound(ctx.requestId);
  }
  if (!active.ok) return unavailable(ctx.requestId);
  if (active.value >= limits.concurrent) return fail("jobs_busy", `${limits.concurrent} jobs are already running; try again when one finishes`, 429, ctx.requestId);

  // FC8: the job holds its price before it exists; beyond the balance it is refused (402).
  const jobId = newUuid();
  const jobPublic = toPublic("job", jobId);
  const credits = (ctx.deps.credits ?? jobCredits)(ctx.executor, ctx.env, ctx.requestId);
  const inputPages = docs.reduce((n, d) => n + (d.pageCount ?? 0), 0);
  const held = await credits.hold({ orgPublic: ctx.orgPublic, jobPublic, appId: app, actor: ctx.actor.subjectId, prices: found.manifest.prices, operation, inputPages, now: ctx.now });
  if (!held.ok) return fail(held.code, held.message, held.status, ctx.requestId);

  const created = await ctx.repo.create({
    id: jobId,
    orgId: ctx.orgId,
    appId: app,
    operation,
    inputs,
    options: options as Record<string, unknown>,
    outputMode: output,
    // eslint-disable-next-line no-restricted-syntax -- jobs_jobs.created_by is TEXT and keeps the public actor id (usr_/sp_), so the job can act as that person
    createdBy: ctx.actor.subjectId,
    actorKind: ctx.actor.subjectType === "user" ? "user" : "api",
    actorEmail: ctx.actor.email,
    now: ctx.now,
  });
  if (!created.ok) {
    if (held.amount) await credits.release(ctx.orgPublic, jobPublic, ctx.now);
    return unavailable(ctx.requestId);
  }
  const job = created.value;
  // Hand it to the runner first, then record it (PW-106): the job need not wait for the audit write.
  const handed = await (ctx.deps.dispatch ?? ((o, j) => dispatchToRunner(ctx.env, o, j)))(ctx.orgId, job.id as Uuid);
  await audit({ events: ctx.events, requestId: ctx.requestId, now: () => ctx.now }, job, "job.created", `Started ${app} ${operation} on ${inputs.length} document(s)`, { jobId: toPublic("job", job.id) });
  if (!handed) {
    await ctx.repo.fail(ctx.orgId, job.id as Uuid, "runner_unavailable", "The job could not be started", ctx.now);
    if (held.amount) await credits.release(ctx.orgPublic, jobPublic, ctx.now);
    return fail("runner_unavailable", "The job could not be started", 503, ctx.requestId);
  }
  return ok({ job: publicJob(job) }, ctx.requestId, 202);
}

async function listJobs(ctx: Ctx, url: URL): Promise<Response> {
  const docParam = url.searchParams.get("documentId");
  if (docParam) {
    const docId = fromPublic("doc", docParam);
    if (!docId || !(await ctx.drive.access("document", docParam))) return notFound(ctx.requestId);
    const r = await ctx.repo.list(ctx.orgId, { docId, limit: 50 });
    if (!r.ok) return unavailable(ctx.requestId);
    const seen = new Map<string, Promise<boolean>>([[docId, Promise.resolve(true)]]);
    const shown: Job[] = [];
    for (const j of r.value) if (await visible(ctx, j, seen)) shown.push(j);
    return ok({ jobs: shown.map(publicJob) }, ctx.requestId);
  }
  const r = await ctx.repo.list(ctx.orgId, { limit: 200 });
  if (!r.ok) return unavailable(ctx.requestId);
  return ok({ jobs: r.value.filter((j) => j.createdBy === ctx.actor.subjectId).slice(0, 50).map(publicJob) }, ctx.requestId);
}

async function getJob(ctx: Ctx, jobId: Uuid): Promise<Response> {
  const r = await ctx.repo.get(ctx.orgId, jobId);
  if (!r.ok || !(await visible(ctx, r.value))) return notFound(ctx.requestId);
  return ok({ job: publicJob(r.value) }, ctx.requestId);
}

async function cancelJob(ctx: Ctx, jobId: Uuid): Promise<Response> {
  const r = await ctx.repo.get(ctx.orgId, jobId);
  if (!r.ok || r.value.createdBy !== ctx.actor.subjectId) return notFound(ctx.requestId);
  const c = await ctx.repo.cancel(ctx.orgId, jobId, ctx.now);
  if (!c.ok) return fail("conflict", "The job has already started", 409, ctx.requestId);
  await (ctx.deps.credits ?? jobCredits)(ctx.executor, ctx.env, ctx.requestId).release(ctx.orgPublic, toPublic("job", jobId), ctx.now);
  await audit({ events: ctx.events, requestId: ctx.requestId, now: () => ctx.now }, c.value, "job.canceled", `Canceled ${c.value.appId} ${c.value.operation}`, { jobId: toPublic("job", jobId) });
  return ok({ job: publicJob(c.value) }, ctx.requestId);
}

async function jobFile(ctx: Ctx, jobId: Uuid, name: string): Promise<Response> {
  const r = await ctx.repo.get(ctx.orgId, jobId);
  if (!r.ok || !(await visible(ctx, r.value))) return notFound(ctx.requestId);
  const file = r.value.result?.files.find((f) => f.name === name);
  if (!file || !keyBelongsTo(file.r2Key, ctx.orgId) || !ctx.env.FILES_BUCKET) return notFound(ctx.requestId);
  const obj = await ctx.env.FILES_BUCKET.get(file.r2Key);
  if (!obj) return notFound(ctx.requestId);
  return new Response(obj.body, {
    headers: {
      "content-type": file.type,
      "content-length": String(obj.size),
      // Result files come from an app's runner: always a download, never rendered in our origin.
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function route(request: Request, env: Env, now: Date = new Date(), deps: RouteDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  const header = request.headers.get("x-request-id");
  const requestId = header && REQUEST_ID.test(header) ? header : generateRequestId();
  if (url.pathname === "/health" && request.method === "GET") {
    return ok({ ok: true, service: "jobs-worker", environment: env.ENVIRONMENT, runners: boundRunners(env) }, requestId);
  }
  const m = url.pathname.match(ORG_ROUTE);
  if (!m) return notFound(requestId);
  const orgId = fromPublic("org", m[1]);
  if (!orgId) return notFound(requestId);
  const rest = m[2] ?? "";

  type H = (ctx: Ctx) => Promise<Response>;
  let handler: H | null = null;
  let allowed: string[] = [];
  let sub: RegExpMatchArray | null;
  if (rest === "" || rest === "/") {
    allowed = ["GET", "POST"];
    handler = request.method === "POST" ? (ctx) => createJob(ctx, request) : request.method === "GET" ? (ctx) => listJobs(ctx, url) : null;
  } else if ((sub = rest.match(/^\/([^/]+)$/))) {
    const id = fromPublic("job", sub[1]);
    allowed = ["GET"];
    handler = id && request.method === "GET" ? (ctx) => getJob(ctx, id) : null;
    if (!id) return notFound(requestId);
  } else if ((sub = rest.match(/^\/([^/]+)\/cancel$/))) {
    const id = fromPublic("job", sub[1]);
    allowed = ["POST"];
    if (!id) return notFound(requestId);
    handler = request.method === "POST" ? (ctx) => cancelJob(ctx, id) : null;
  } else if ((sub = rest.match(/^\/([^/]+)\/files\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/))) {
    const id = fromPublic("job", sub[1]);
    const name = sub[2]!;
    allowed = ["GET"];
    if (!id) return notFound(requestId);
    handler = request.method === "GET" ? (ctx) => jobFile(ctx, id, name) : null;
  } else return notFound(requestId);
  if (!handler) return allowed.length ? methodNotAllowed(requestId) : notFound(requestId);

  const actor = resolveActor(request);
  if (!actor) return fail("unauthenticated", "Authentication required", 401, requestId);
  if (!env.PLATFORM_DB || !env.FILES_WORKER) return unavailable(requestId);
  const executor = createSqlExecutor(env.PLATFORM_DB as never);
  const orgPublic = toPublic("org", orgId);
  try {
    return await handler({
      env,
      requestId,
      actor,
      orgId,
      orgPublic,
      executor,
      repo: createJobsRepository(executor),
      drive: driveFor(env, orgPublic, actor, requestId),
      now,
      deps,
      events: createEventsRepository(executor),
    });
  } catch (e) {
    if (e instanceof DriveError && e.status === 404) return notFound(requestId);
    console.error(JSON.stringify({ level: "error", msg: "jobs-worker request failed", requestId, error: e instanceof Error ? e.name : "unknown" }));
    return unavailable(requestId);
  } finally {
    await executor.dispose();
  }
}
