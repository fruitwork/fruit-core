import { appBindingName, type AppManifest } from "@fruit/contracts/apps";
import { APP_TOOL_OPERATION, type ToolCatalog, type ToolEntry } from "@fruit/contracts/tools";
import { createAppsRepository, type StoredApp, type StoredToolCatalog } from "@saas/db/apps";
import type { SqlExecutor } from "@saas/db/d1";
import type { Principal } from "./auth.js";
import type { Env } from "./env.js";

// The apps' tools (FC5), as the gateway offers them to one principal: from the registry (D1),
// every app that is available, turned on in the principal's org, declares `tools`, and has an
// uploaded catalog. An executor is offered only where it can run: `cloud` needs the app's runner
// bound in jobs-worker (RUNNER_<ID>, read from its /health) and the app's `tool` job operation;
// `session` is the person's open editor (the relay comes in FC7). An app with neither runnable
// offers no tools.

const TTL_MS = 60_000;
let registryCache: { at: number; apps: StoredApp[]; catalogs: StoredToolCatalog[] } | null = null;
let runnersCache: { at: number; names: string[] } | null = null;

export function resetCatalogCaches(): void {
  registryCache = null;
  runnersCache = null;
}

async function runnerBindings(env: Env, now: number): Promise<string[]> {
  if (!env.JOBS_WORKER) return [];
  if (runnersCache && now - runnersCache.at < TTL_MS) return runnersCache.names;
  try {
    const res = await env.JOBS_WORKER.fetch("https://jobs.internal/health");
    const list = ((await res.json()) as { data?: { runners?: unknown } }).data?.runners;
    const names = Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : [];
    runnersCache = { at: now, names };
    return names;
  } catch {
    return [];
  }
}

/** The executors one app's tools can use here, given the runners jobs-worker has. */
export function executorsFor(manifest: AppManifest, runners: Set<string>): ToolEntry["executors"] {
  const declared = manifest.tools?.executors ?? [];
  const out: ToolEntry["executors"] = [];
  const hasToolOp = manifest.jobs?.operations.some((op) => op.name === APP_TOOL_OPERATION) ?? false;
  if (declared.includes("cloud") && hasToolOp && runners.has(appBindingName("runner", manifest.id))) out.push("cloud");
  if (declared.includes("session")) out.push("session");
  return out;
}

/** Every app tool the principal's org can use, sorted by app then name. */
export async function loadAppTools(env: Env, executor: SqlExecutor | null, principal: Principal, now: number = Date.now()): Promise<ToolEntry[]> {
  if (!executor) return [];
  const repo = createAppsRepository(executor);
  if (!registryCache || now - registryCache.at >= TTL_MS) {
    const [apps, catalogs] = await Promise.all([repo.listApps(), repo.listToolCatalogs()]);
    registryCache = { at: now, apps, catalogs };
  }
  const [runners, choices] = await Promise.all([runnerBindings(env, now), repo.listOrgApps(principal.orgId)]);
  const off = new Set(choices.filter((c) => !c.enabled).map((c) => c.appId));
  const catalogs = new Map(registryCache.catalogs.map((c) => [c.appId, c.catalog as ToolCatalog]));
  const runnerSet = new Set(runners);
  const entries: ToolEntry[] = [];
  for (const app of registryCache.apps) {
    const catalog = catalogs.get(app.id);
    if (app.status !== "available" || off.has(app.id) || !catalog) continue;
    const executors = executorsFor(app.manifest as AppManifest, runnerSet);
    if (!executors.length) continue;
    for (const t of catalog.tools) entries.push({ app: app.id, executors, name: t.name, readOnly: t.readOnly, description: t.description, inputSchema: t.inputSchema });
  }
  return entries.sort((a, b) => a.app.localeCompare(b.app) || a.name.localeCompare(b.name));
}
