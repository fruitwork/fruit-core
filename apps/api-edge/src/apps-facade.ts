// The app registry (FC3) at the edge: GET /v1/apps and /v1/apps/{appId} (public: the launcher, the
// site and app pages read them), PUT /v1/admin/apps/{appId}/manifest and …/catalog (FC5) (the app's deploy identity:
// a GitHub Actions OIDC token, see ./github-oidc.ts), GET /v1/organizations/{org}/apps and
// PATCH /v1/organizations/{org}/apps/{appId} (signed-in org members and admins). Served by
// config-worker; the edge adds which APP_* bindings it has and which RUNNER_* bindings jobs-worker
// has (FC4, from its /health), so an app whose worker or runner is not bound reads as unavailable
// instead of breaking a page.

import type { Env } from "./env";
import { errorResponse } from "./http";
import { resolveActor } from "./resolve-actor";
import { verifyDeployIdentity } from "./github-oidc";

const APPS_RE = /^\/v1\/apps$/;
const APP_RE = /^\/v1\/apps\/[a-z][a-z0-9-]{1,30}$/;
const APP_MANIFEST_RE = /^\/v1\/admin\/apps\/([a-z][a-z0-9-]{1,30})\/(?:manifest|catalog)$/;
const ORG_APPS_RE = /^\/v1\/organizations\/[^/]+\/apps(\/[a-z][a-z0-9-]{1,30})?$/;

export function isAppsRoute(pathname: string): boolean {
  return APPS_RE.test(pathname) || APP_RE.test(pathname) || APP_MANIFEST_RE.test(pathname) || ORG_APPS_RE.test(pathname);
}

/** The APP_* service bindings this edge has (`APP_PDF`), for the registry's availability check. */
export function appBindings(env: Env): string[] {
  return Object.entries(env as unknown as Record<string, unknown>)
    .filter(([k, v]) => /^APP_[A-Z0-9_]+$/.test(k) && !!v && typeof (v as { fetch?: unknown }).fetch === "function")
    .map(([k]) => k)
    .sort();
}

/** jobs-worker's RUNNER_* bindings, kept a minute per isolate; none when it cannot be asked. */
let runnersCache: { at: number; names: string[] } | null = null;
const RUNNERS_TTL_MS = 60_000;

export function resetRunnersCache(): void {
  runnersCache = null;
}

export async function runnerBindings(env: Env, now: number = Date.now()): Promise<string[]> {
  if (!env.JOBS_WORKER) return [];
  if (runnersCache && now - runnersCache.at < RUNNERS_TTL_MS) return runnersCache.names;
  try {
    const res = await env.JOBS_WORKER.fetch("https://jobs.internal/health");
    const body = (await res.json()) as { data?: { runners?: unknown } };
    const list = body.data?.runners;
    const names = Array.isArray(list) ? list.filter((n): n is string => typeof n === "string" && /^RUNNER_[A-Z0-9_]+$/.test(n)) : [];
    runnersCache = { at: now, names };
    return names;
  } catch {
    // Not cached: the next request asks again.
    return [];
  }
}

export async function handleAppsRoute(
  request: Request,
  env: Env,
  requestId: string,
  pathname: string,
  opts: { fetcher?: typeof fetch } = {},
): Promise<Response> {
  if (!env.CONFIG_WORKER) return errorResponse("internal_error", "App registry unavailable", 503, requestId);

  const bindings = [...appBindings(env), ...(APP_MANIFEST_RE.test(pathname) ? [] : await runnerBindings(env))];
  const headers = new Headers({ "x-request-id": requestId, "x-edge-app-bindings": bindings.join(",") });
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const manifest = pathname.match(APP_MANIFEST_RE);
  if (manifest) {
    if (request.method !== "PUT") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const auth = request.headers.get("authorization") ?? "";
    const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    if (!token) return errorResponse("unauthenticated", "A deploy identity token is required", 401, requestId);
    const verified = await verifyDeployIdentity(token, manifest[1]!, env.ENVIRONMENT, env.APP_DEPLOYERS, opts.fetcher ? { fetcher: opts.fetcher } : {});
    if (!verified.ok) {
      return errorResponse(verified.status === 401 ? "unauthenticated" : "forbidden", verified.message, verified.status, requestId);
    }
    headers.set("x-deploy-identity", verified.identity);
  } else if (ORG_APPS_RE.test(pathname)) {
    if (!env.IDENTITY_WORKER) return errorResponse("internal_error", "Authentication service unavailable", 503, requestId);
    const actor = await resolveActor(request, env, requestId);
    if ("error" in actor) return actor.error;
    headers.set("x-actor-subject-id", actor.subjectId);
    headers.set("x-actor-subject-type", actor.subjectType);
    headers.set("x-actor-email", actor.email);
  } else if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const url = new URL(request.url);
  const init: RequestInit = { method: request.method, headers };
  if (request.method === "PUT" || request.method === "PATCH") init.body = await request.text();
  try {
    const downstream = await env.CONFIG_WORKER.fetch(new URL(pathname + url.search, "https://config.internal").toString(), init);
    return new Response(downstream.body, { status: downstream.status, headers: downstream.headers });
  } catch {
    return errorResponse("internal_error", "App registry unavailable", 503, requestId);
  }
}
