// The app registry (FC3): GET /v1/apps, GET /v1/apps/{appId}, PUT /v1/admin/apps/{appId}/manifest,
// PUT /v1/admin/apps/{appId}/catalog (FC5: the app's tool catalog, after its manifest),
// GET /v1/organizations/{org}/apps and PATCH /v1/organizations/{org}/apps/{appId}.
//
// The edge reaches these over the CONFIG_WORKER binding (no public route). It tells this worker two
// things it alone knows: which APP_* bindings it has in this environment (x-edge-app-bindings,
// on reads, so an app whose declared app worker is not bound shows as unavailable), and, on a
// registration, the deploy identity it verified (x-deploy-identity: a GitHub Actions OIDC token for
// the app's repository on main, checked against the edge's APP_DEPLOYERS).

import {
  CONTRACTS_VERSION,
  appBindingName,
  canonicalJson,
  expandAppTemplate,
  validateAppManifest,
  type AppManifest,
  type PublicApp,
  type PublicAppDetail,
  type PublicOrgApp,
} from "@fruit/contracts/apps";
import type { PolicyResource } from "@fruit/contracts/policy";
import { validateToolCatalog } from "@fruit/contracts/tools";
import { createAppsRepository, type AppsRepository, type StoredApp } from "@saas/db/apps";
import { createEventsRepository, type EventsRepository } from "@saas/db/events";
import { createSqlExecutor } from "@saas/db/d1";
import { uuidFromPublicId } from "@saas/db";
import type { Env } from "./env.js";
import type { ActorContext } from "./router.js";
import { errorResponse, successResponse, validationError } from "./http.js";
import { parseOrgPublicId } from "./ids.js";
import { fetchAuthorizationContext } from "./membership-client.js";
import { authorizeViaPolicy } from "./policy-client.js";

export const APPS_RE = /^\/v1\/apps$/;
export const APP_RE = /^\/v1\/apps\/([a-z][a-z0-9-]{1,30})$/;
export const APP_MANIFEST_RE = /^\/v1\/admin\/apps\/([^/]+)\/manifest$/;
export const APP_CATALOG_RE = /^\/v1\/admin\/apps\/([^/]+)\/catalog$/;
export const ORG_APPS_RE = /^\/v1\/organizations\/([^/]+)\/apps$/;
export const ORG_APP_RE = /^\/v1\/organizations\/([^/]+)\/apps\/([^/]+)$/;

export function isAppsRoute(pathname: string): boolean {
  return [APPS_RE, APP_RE, APP_MANIFEST_RE, APP_CATALOG_RE, ORG_APPS_RE, ORG_APP_RE].some((re) => re.test(pathname));
}

export interface AppsDeps {
  repo: AppsRepository;
  events?: Pick<EventsRepository, "appendEventWithAudit">;
  /** Replaces the membership + policy check (tests). */
  authorize?: (actor: ActorContext, orgId: string, action: string) => Promise<boolean>;
  now?: () => Date;
}

function depsFor(env: Env): AppsDeps | null {
  if (!env.PLATFORM_DB) return null;
  const db = createSqlExecutor(env.PLATFORM_DB);
  return { repo: createAppsRepository(db), events: createEventsRepository(db) };
}

function edgeBindings(request: Request): Set<string> {
  return new Set((request.headers.get("x-edge-app-bindings") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
}

/** What the launcher, nav and Open with see for one stored app in this environment. */
export function toPublicApp(app: StoredApp, environment: string, bindings: Set<string>): PublicApp {
  const m = app.manifest as AppManifest;
  let status = app.status;
  let reason: string | null = null;
  if (status === "available" && m.bindings.app && !bindings.has(appBindingName("app", m.id))) {
    status = "unavailable";
    reason = `the edge has no ${appBindingName("app", m.id)} binding in ${environment}`;
  } else if (status === "available" && m.bindings.runner && !bindings.has(appBindingName("runner", m.id))) {
    // FC4: jobs-worker has no runner for it, so its jobs (and cloud tools) cannot run here.
    status = "unavailable";
    reason = `jobs-worker has no ${appBindingName("runner", m.id)} binding in ${environment}`;
  }
  const env = (t: string) => expandAppTemplate(t, { env: environment });
  return {
    id: app.id,
    name: app.name,
    fruit: m.fruit,
    status,
    reason,
    fileTypes: m.fileTypes,
    routes: { editor: m.routes.editor ? env(m.routes.editor) : null, pages: m.routes.pages.map((p) => ({ ...p, url: env(p.url) })) },
    executors: m.tools?.executors ?? [],
    jobs: m.jobs?.operations ?? [],
    contractsVersion: app.contractsVersion,
    manifestHash: app.manifestHash,
    updatedAt: app.updatedAt,
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleAppsRoute(
  request: Request,
  env: Env,
  requestId: string,
  actor: ActorContext | null,
  injected?: AppsDeps,
): Promise<Response> {
  const deps = injected ?? depsFor(env);
  if (!deps) return errorResponse("internal_error", "Service unavailable", 503, requestId);
  const { pathname } = new URL(request.url);
  const environment = env.ENVIRONMENT;
  const now = () => (deps.now ? deps.now() : new Date());

  // ── The registry: public reads ────────────────────────────
  if (APPS_RE.test(pathname)) {
    if (request.method !== "GET") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const bindings = edgeBindings(request);
    const apps = (await deps.repo.listApps()).map((a) => toPublicApp(a, environment, bindings));
    return successResponse({ apps }, requestId);
  }

  let m = pathname.match(APP_RE);
  if (m) {
    if (request.method !== "GET") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const app = await deps.repo.getApp(m[1]!);
    if (!app) return errorResponse("not_found", "No such app", 404, requestId);
    const detail: PublicAppDetail = { ...toPublicApp(app, environment, edgeBindings(request)), manifest: app.manifest as AppManifest };
    return successResponse({ app: detail }, requestId);
  }

  // ── Registration: the app's deploy identity only ──────────
  m = pathname.match(APP_MANIFEST_RE);
  if (m) {
    if (request.method !== "PUT") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const identity = request.headers.get("x-deploy-identity");
    if (!identity) return errorResponse("unauthenticated", "A deploy identity is required", 401, requestId);
    const appId = m[1]!;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
    }
    const result = validateAppManifest(body);
    const errors = result.ok ? [] : [...result.errors];
    if (result.ok && result.manifest.id !== appId) errors.push({ path: "id", message: `must be ${appId}, the app this route registers` });
    if (errors.length) {
      console.log(JSON.stringify({ msg: "app.refused", appId, identity, errors: errors.length, requestId }));
      return new Response(
        JSON.stringify({ error: { code: "validation_failed", message: "The manifest is not valid", requestId, details: { manifest: errors } } }),
        { status: 422, headers: { "content-type": "application/json", "x-request-id": requestId } },
      );
    }
    const manifest = (result as { ok: true; manifest: AppManifest }).manifest;
    const hash = await sha256Hex(canonicalJson(manifest));
    const existing = await deps.repo.getApp(appId);
    if (existing && existing.manifestHash === hash && existing.contractsVersion === CONTRACTS_VERSION) {
      return successResponse({ app: toPublicApp(existing, environment, edgeBindings(request)), changed: false }, requestId);
    }
    const stored = await deps.repo.registerApp({
      id: appId,
      name: manifest.name,
      manifest,
      manifestHash: hash,
      contractsVersion: CONTRACTS_VERSION,
      status: "available",
      registeredBy: identity,
      fileTypes: manifest.fileTypes,
      now: now(),
    });
    console.log(JSON.stringify({ msg: "app.registered", appId, identity, hash, requestId }));
    return successResponse({ app: toPublicApp(stored, environment, edgeBindings(request)), changed: true }, requestId, existing ? 200 : 201);
  }

  // ── The tool catalog (FC5): the app's deploy identity, after its manifest ──
  m = pathname.match(APP_CATALOG_RE);
  if (m) {
    if (request.method !== "PUT") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const identity = request.headers.get("x-deploy-identity");
    if (!identity) return errorResponse("unauthenticated", "A deploy identity is required", 401, requestId);
    const appId = m[1]!;
    const app = await deps.repo.getApp(appId);
    if (!app) return errorResponse("not_found", "Register the app's manifest first", 404, requestId);
    if (!(app.manifest as AppManifest).tools) return errorResponse("conflict", "The app's manifest declares no tools", 409, requestId);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
    }
    const result = validateToolCatalog(body, appId);
    if (!result.ok) {
      console.log(JSON.stringify({ msg: "app.catalog_refused", appId, identity, errors: result.errors.length, requestId }));
      return new Response(
        JSON.stringify({ error: { code: "validation_failed", message: "The tool catalog is not valid", requestId, details: { catalog: result.errors.slice(0, 50) } } }),
        { status: 422, headers: { "content-type": "application/json", "x-request-id": requestId } },
      );
    }
    const hash = await sha256Hex(canonicalJson(result.catalog));
    const existing = await deps.repo.getToolCatalog(appId);
    const summary = (c: { catalogHash: string; toolCount: number; updatedAt: string }) => ({ appId, tools: c.toolCount, catalogHash: c.catalogHash, updatedAt: c.updatedAt });
    if (existing && existing.catalogHash === hash) return successResponse({ catalog: summary(existing), changed: false }, requestId);
    const stored = await deps.repo.putToolCatalog({ appId, catalog: result.catalog, catalogHash: hash, toolCount: result.catalog.tools.length, registeredBy: identity, now: now() });
    console.log(JSON.stringify({ msg: "app.catalog_registered", appId, identity, hash, tools: stored.toolCount, requestId }));
    return successResponse({ catalog: summary(stored), changed: true }, requestId, existing ? 200 : 201);
  }

  // ── Per-org enablement: org members read, org admins write ─
  m = pathname.match(ORG_APP_RE) ?? pathname.match(ORG_APPS_RE);
  if (m) {
    if (!actor) return errorResponse("unauthenticated", "Authentication required", 401, requestId);
    const orgId = parseOrgPublicId(m[1]!);
    if (!orgId) return errorResponse("not_found", "Not found", 404, requestId);
    const item = m[2];
    const write = item !== undefined;
    if (write && request.method !== "PATCH") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    if (!write && request.method !== "GET") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const action = write ? "organization.config.write" : "organization.config.read";
    if (!(await authorize(env, deps, actor, orgId, action, requestId))) return errorResponse("not_found", "Not found", 404, requestId);

    const bindings = edgeBindings(request);
    if (!write) {
      const [apps, choices] = await Promise.all([deps.repo.listApps(), deps.repo.listOrgApps(orgId)]);
      const byApp = new Map(choices.map((c) => [c.appId, c]));
      const data: PublicOrgApp[] = apps.map((a) => {
        const view = toPublicApp(a, environment, bindings);
        const choice = byApp.get(a.id);
        return { appId: a.id, name: a.name, status: view.status, enabled: choice ? choice.enabled : true, updatedAt: choice?.updatedAt ?? null };
      });
      return successResponse({ apps: data }, requestId);
    }

    const app = await deps.repo.getApp(item!);
    if (!app) return errorResponse("not_found", "No such app", 404, requestId);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
    }
    const enabled = (body as { enabled?: unknown } | null)?.enabled;
    if (typeof enabled !== "boolean") return validationError(requestId, { enabled: ["must be true or false"] });
    const at = now();
    // Stored as the member's UUID, like every *_by column; the public usr_ id is decoded first.
    const updatedBy = uuidFromPublicId(actor.subjectId) ?? actor.subjectId;
    const choice = await deps.repo.setOrgApp({ orgId, appId: app.id, enabled, updatedBy, now: at });
    if (deps.events) {
      await deps.events.appendEventWithAudit({
        event: {
          id: crypto.randomUUID().replace(/-/g, ""),
          type: enabled ? "app.enabled" : "app.disabled",
          version: 1,
          source: "config-worker",
          occurredAt: at,
          actorType: actor.subjectType,
          actorId: actor.subjectId,
          orgId,
          projectId: null,
          environmentId: null,
          subjectKind: "app",
          subjectId: app.id,
          subjectName: app.name,
          requestId,
          payload: { appId: app.id, enabled },
        },
        audit: { id: crypto.randomUUID().replace(/-/g, ""), category: "config", description: `${app.name} ${enabled ? "enabled" : "disabled"} for the organization`, projectId: null, environmentId: null },
      });
    }
    const view = toPublicApp(app, environment, bindings);
    const data: PublicOrgApp = { appId: app.id, name: app.name, status: view.status, enabled: choice.enabled, updatedAt: choice.updatedAt };
    return successResponse({ app: data }, requestId);
  }

  return errorResponse("not_found", "Not found", 404, requestId);
}

async function authorize(env: Env, deps: AppsDeps, actor: ActorContext, orgId: string, action: string, requestId: string): Promise<boolean> {
  if (deps.authorize) return deps.authorize(actor, orgId, action);
  if (!env.MEMBERSHIP_WORKER || !env.POLICY_WORKER) return false;
  const ctx = await fetchAuthorizationContext(env.MEMBERSHIP_WORKER, actor.subjectId, actor.subjectType, orgId, requestId);
  if (!ctx.ok) return false;
  const resource: PolicyResource = { kind: "organization", orgId };
  const result = await authorizeViaPolicy(env.POLICY_WORKER, actor.subjectId, actor.subjectType, action, resource, ctx.memberships, requestId);
  return result.allow;
}
