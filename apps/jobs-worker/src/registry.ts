import { appJobOperation, type AppJobOperation, type AppManifest } from "@fruit/contracts/apps";
import { createAppsRepository } from "@saas/db/apps";
import type { SqlExecutor } from "@saas/db/d1";
import type { Uuid } from "@saas/db/ids";

// What an app's jobs may be (FC4): its registered manifest (FC3, `jobs.operations`), and whether
// the org has it on. Read from the same D1 the registry writes. An app that is not registered,
// is refused, or is off in this org takes no jobs there.

export type AppLookup =
  | { ok: true; manifest: AppManifest; operation: AppJobOperation }
  | { ok: false; reason: "no_app" | "no_operation" | "disabled" };

export async function lookupOperation(executor: SqlExecutor, orgId: Uuid, appId: string, operation: string): Promise<AppLookup> {
  const repo = createAppsRepository(executor);
  const [app, choices] = await Promise.all([repo.getApp(appId), repo.listOrgApps(orgId)]);
  if (!app || app.status === "refused") return { ok: false, reason: "no_app" };
  const manifest = app.manifest as AppManifest;
  const op = appJobOperation(manifest, operation);
  if (!op) return { ok: false, reason: "no_operation" };
  if (choices.find((c) => c.appId === appId)?.enabled === false) return { ok: false, reason: "disabled" };
  return { ok: true, manifest, operation: op };
}
