import type { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { createSqlExecutor } from "@saas/db/d1";
import { createAppsRepository, type AppsRepository } from "@saas/db/apps";
import { manifest } from "@saas/db";
import { d1Over, migratedDatabase, MIGRATIONS_ROOT } from "./sqlite-harness.js";

// App tool catalogs (FC5, migration 309) on a REAL SQLite engine: one per app, replaced whole,
// bounded in size, and removed with the app.

let db: DatabaseSync;
let repo: AppsRepository;
const T0 = new Date("2026-12-05T10:00:00.000Z");
beforeEach(async () => {
  db = migratedDatabase();
  db.exec("PRAGMA foreign_keys = ON");
  repo = createAppsRepository(createSqlExecutor(d1Over(db)));
  await repo.registerApp({ id: "sample", name: "Sample", manifest: { id: "sample" }, manifestHash: "h", contractsVersion: "0.4.0", status: "available", registeredBy: "repo:x", fileTypes: [], now: T0 });
});
afterEach(() => db.close());

const catalog = (n: number) => ({ catalogVersion: 1, app: "sample", tools: Array.from({ length: n }, (_, i) => ({ name: `t${i}`, readOnly: true, description: "d", inputSchema: { type: "object" } })) });

describe("migration 309_apps_tool_catalogs (FC5)", () => {
  it("is in the manifest under apps, with the on-disk checksum", () => {
    const entry = manifest.migrations.find((m) => m.id === "309_apps_tool_catalogs");
    expect(entry?.context).toBe("apps");
    expect(entry?.checksum).toBe(createHash("sha256").update(readFileSync(resolve(MIGRATIONS_ROOT, "309_apps_tool_catalogs/up.sql"), "utf8")).digest("hex"));
  });

  it("stores one catalog per app, replaced whole, and lists them", async () => {
    expect(await repo.getToolCatalog("sample")).toBeNull();
    await repo.putToolCatalog({ appId: "sample", catalog: catalog(2), catalogHash: "a", toolCount: 2, registeredBy: "repo:x", now: T0 });
    const replaced = await repo.putToolCatalog({ appId: "sample", catalog: catalog(3), catalogHash: "b", toolCount: 3, registeredBy: "repo:y", now: new Date(T0.getTime() + 1000) });
    expect(replaced).toMatchObject({ appId: "sample", catalogHash: "b", toolCount: 3, registeredBy: "repo:y" });
    const stored = await repo.getToolCatalog("sample");
    expect(stored).toMatchObject({ catalogHash: "b", toolCount: 3, updatedAt: "2026-12-05T10:00:01.000Z" });
    expect((stored!.catalog as { tools: unknown[] }).tools).toHaveLength(3);
    expect((await repo.listToolCatalogs()).map((c) => c.appId)).toEqual(["sample"]);
  });

  it("refuses a catalog for an unknown app, an empty one or more than 500 tools", async () => {
    await expect(repo.putToolCatalog({ appId: "nope", catalog: catalog(1), catalogHash: "a", toolCount: 1, registeredBy: "r", now: T0 })).rejects.toThrow();
    await expect(repo.putToolCatalog({ appId: "sample", catalog: catalog(0), catalogHash: "a", toolCount: 0, registeredBy: "r", now: T0 })).rejects.toThrow();
    await expect(repo.putToolCatalog({ appId: "sample", catalog: catalog(1), catalogHash: "a", toolCount: 501, registeredBy: "r", now: T0 })).rejects.toThrow();
  });

  it("goes with its app", async () => {
    await repo.putToolCatalog({ appId: "sample", catalog: catalog(1), catalogHash: "a", toolCount: 1, registeredBy: "r", now: T0 });
    db.exec("DELETE FROM apps_apps WHERE id = 'sample'");
    expect(await repo.listToolCatalogs()).toEqual([]);
  });
});
