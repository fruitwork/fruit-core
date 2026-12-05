// The app registry (FC3, migration 307): apps, the file types they open, per-org enablement.

import type { SqlExecutor } from "../d1/executor.js";
import { executeBatch } from "../d1/executor.js";
import { parseJsonColumn } from "../json.js";

export interface StoredApp {
  id: string;
  name: string;
  /** The validated manifest, as JSON (the worker types it with @fruit/contracts). */
  manifest: unknown;
  manifestHash: string;
  contractsVersion: string;
  status: "available" | "unavailable" | "refused";
  registeredBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredOrgApp {
  orgId: string;
  appId: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface RegisterAppInput {
  id: string;
  name: string;
  manifest: unknown;
  manifestHash: string;
  contractsVersion: string;
  status: StoredApp["status"];
  registeredBy: string;
  fileTypes: Array<{ mime: string; extensions: string[]; opens: boolean; preview: string }>;
  now: Date;
}

export interface StoredToolCatalog {
  appId: string;
  /** The validated catalog ({catalogVersion, app, tools}); the worker types it with @fruit/contracts/tools. */
  catalog: unknown;
  catalogHash: string;
  toolCount: number;
  registeredBy: string;
  updatedAt: string;
}

export interface AppsRepository {
  listApps(): Promise<StoredApp[]>;
  getApp(id: string): Promise<StoredApp | null>;
  /** Insert or replace the app and rewrite its file types, atomically. */
  registerApp(input: RegisterAppInput): Promise<StoredApp>;
  listOrgApps(orgId: string): Promise<StoredOrgApp[]>;
  setOrgApp(input: { orgId: string; appId: string; enabled: boolean; updatedBy: string; now: Date }): Promise<StoredOrgApp>;
  /** FC5 (migration 309): the app's tool catalog, or null before one is uploaded. */
  getToolCatalog(appId: string): Promise<StoredToolCatalog | null>;
  listToolCatalogs(): Promise<StoredToolCatalog[]>;
  putToolCatalog(input: { appId: string; catalog: unknown; catalogHash: string; toolCount: number; registeredBy: string; now: Date }): Promise<StoredToolCatalog>;
}

function mapCatalog(row: Record<string, unknown>): StoredToolCatalog {
  return {
    appId: row.app_id as string,
    catalog: parseJsonColumn<unknown>(row.catalog_json, null),
    catalogHash: row.catalog_hash as string,
    toolCount: Number(row.tool_count),
    registeredBy: row.registered_by as string,
    updatedAt: row.updated_at as string,
  };
}

const CATALOG_COLUMNS = "app_id, catalog_json, catalog_hash, tool_count, registered_by, updated_at";

function mapApp(row: Record<string, unknown>): StoredApp {
  return {
    id: row.id as string,
    name: row.name as string,
    manifest: parseJsonColumn<unknown>(row.manifest_json, null),
    manifestHash: row.manifest_hash as string,
    contractsVersion: row.contracts_v as string,
    status: row.status as StoredApp["status"],
    registeredBy: row.registered_by as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function mapOrgApp(row: Record<string, unknown>): StoredOrgApp {
  return {
    orgId: row.org_id as string,
    appId: row.app_id as string,
    enabled: Number(row.enabled) === 1,
    updatedBy: row.updated_by as string,
    updatedAt: row.updated_at as string,
  };
}

const APP_COLUMNS = "id, name, manifest_json, manifest_hash, contracts_v, status, registered_by, created_at, updated_at";

export function createAppsRepository(db: SqlExecutor): AppsRepository {
  return {
    async listApps() {
      const r = await db.execute(`SELECT ${APP_COLUMNS} FROM apps_apps ORDER BY name, id`);
      return r.rows.map(mapApp);
    },

    async getApp(id) {
      const r = await db.execute(`SELECT ${APP_COLUMNS} FROM apps_apps WHERE id = $1`, [id]);
      return r.rows[0] ? mapApp(r.rows[0]) : null;
    },

    async registerApp(input) {
      const now = input.now.toISOString();
      await executeBatch(db, [
        {
          text: `INSERT INTO apps_apps (id, name, manifest_json, manifest_hash, contracts_v, status, registered_by, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
                 ON CONFLICT (id) DO UPDATE SET name = excluded.name, manifest_json = excluded.manifest_json,
                   manifest_hash = excluded.manifest_hash, contracts_v = excluded.contracts_v, status = excluded.status,
                   registered_by = excluded.registered_by, updated_at = excluded.updated_at`,
          params: [input.id, input.name, JSON.stringify(input.manifest), input.manifestHash, input.contractsVersion, input.status, input.registeredBy, now],
        },
        { text: "DELETE FROM apps_file_types WHERE app_id = $1", params: [input.id] },
        ...input.fileTypes.map((ft) => ({
          text: "INSERT INTO apps_file_types (app_id, mime, extensions_json, opens, preview) VALUES ($1, $2, $3, $4, $5)",
          params: [input.id, ft.mime, JSON.stringify(ft.extensions), ft.opens ? 1 : 0, ft.preview],
        })),
      ]);
      const stored = await this.getApp(input.id);
      if (!stored) throw new Error("app registration did not persist");
      return stored;
    },

    async listOrgApps(orgId) {
      const r = await db.execute("SELECT org_id, app_id, enabled, updated_by, updated_at FROM apps_org_apps WHERE org_id = $1", [orgId]);
      return r.rows.map(mapOrgApp);
    },

    async setOrgApp({ orgId, appId, enabled, updatedBy, now }) {
      const at = now.toISOString();
      await db.execute(
        `INSERT INTO apps_org_apps (org_id, app_id, enabled, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (org_id, app_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [orgId, appId, enabled ? 1 : 0, updatedBy, at],
      );
      return { orgId, appId, enabled, updatedBy, updatedAt: at };
    },

    async getToolCatalog(appId) {
      const r = await db.execute(`SELECT ${CATALOG_COLUMNS} FROM apps_tool_catalogs WHERE app_id = $1`, [appId]);
      return r.rows[0] ? mapCatalog(r.rows[0]) : null;
    },

    async listToolCatalogs() {
      const r = await db.execute(`SELECT ${CATALOG_COLUMNS} FROM apps_tool_catalogs ORDER BY app_id`);
      return r.rows.map(mapCatalog);
    },

    async putToolCatalog({ appId, catalog, catalogHash, toolCount, registeredBy, now }) {
      const at = now.toISOString();
      await db.execute(
        `INSERT INTO apps_tool_catalogs (app_id, catalog_json, catalog_hash, tool_count, registered_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (app_id) DO UPDATE SET catalog_json = excluded.catalog_json, catalog_hash = excluded.catalog_hash,
           tool_count = excluded.tool_count, registered_by = excluded.registered_by, updated_at = excluded.updated_at`,
        [appId, JSON.stringify(catalog), catalogHash, toolCount, registeredBy, at],
      );
      return { appId, catalog, catalogHash, toolCount, registeredBy, updatedAt: at };
    },
  };
}
