// The app registry (FC3) in config-worker: public reads, registration by deploy identity only,
// refused manifests never stored, per-org enablement for org admins.
import { handleAppsRoute, type AppsDeps } from "@config-worker/apps";
import type { Env } from "@config-worker/env";
import type { AppsRepository, StoredApp, StoredOrgApp, StoredToolCatalog, RegisterAppInput } from "@saas/db/apps";
import { CONTRACTS_VERSION, type AppManifest } from "@fruit/contracts/apps";

const ORG = "org_11111111111111111111111111111111";
const ORG_UUID = "11111111-1111-1111-1111-111111111111";
const env = { ENVIRONMENT: "stage" } as Env;
const admin = { subjectId: "usr_admin", subjectType: "user" };
const member = { subjectId: "usr_member", subjectType: "user" };

const manifest = (over: Partial<AppManifest> = {}): AppManifest => ({
  manifestVersion: 1,
  id: "pdf",
  name: "Fruit PDF",
  fruit: { icon: "🍑", color: "#e11d48" },
  fileTypes: [{ mime: "application/pdf", extensions: ["pdf"], opens: true, preview: "thumbnail" }],
  routes: {
    editor: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/edit/{docId}?org={orgId}",
    pages: [{ id: "envelopes", title: "Envelopes", url: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/envelopes" }],
  },
  bindings: { app: "fruit-pdf-app-worker-{env}", runner: "fruit-pdf-runner-worker-{env}" },
  ...over,
});

function memoryRepo(): AppsRepository & { apps: Map<string, StoredApp>; fileTypes: Map<string, RegisterAppInput["fileTypes"]>; org: StoredOrgApp[]; catalogs: Map<string, StoredToolCatalog> } {
  const apps = new Map<string, StoredApp>();
  const catalogs = new Map<string, StoredToolCatalog>();
  const fileTypes = new Map<string, RegisterAppInput["fileTypes"]>();
  const org: StoredOrgApp[] = [];
  return {
    apps,
    fileTypes,
    org,
    catalogs,
    async getToolCatalog(appId) {
      return catalogs.get(appId) ?? null;
    },
    async listToolCatalogs() {
      return [...catalogs.values()];
    },
    async putToolCatalog(i) {
      const row = { appId: i.appId, catalog: i.catalog, catalogHash: i.catalogHash, toolCount: i.toolCount, registeredBy: i.registeredBy, updatedAt: i.now.toISOString() };
      catalogs.set(i.appId, row);
      return row;
    },
    async listApps() {
      return [...apps.values()];
    },
    async getApp(id) {
      return apps.get(id) ?? null;
    },
    async registerApp(i) {
      const prev = apps.get(i.id);
      const at = i.now.toISOString();
      const s: StoredApp = { id: i.id, name: i.name, manifest: i.manifest, manifestHash: i.manifestHash, contractsVersion: i.contractsVersion, status: i.status, registeredBy: i.registeredBy, createdAt: prev?.createdAt ?? at, updatedAt: at };
      apps.set(i.id, s);
      fileTypes.set(i.id, i.fileTypes);
      return s;
    },
    async listOrgApps(orgId) {
      return org.filter((o) => o.orgId === orgId);
    },
    async setOrgApp({ orgId, appId, enabled, updatedBy, now }) {
      const i = org.findIndex((o) => o.orgId === orgId && o.appId === appId);
      const row = { orgId, appId, enabled, updatedBy, updatedAt: now.toISOString() };
      if (i >= 0) org[i] = row;
      else org.push(row);
      return row;
    },
  };
}

function setup() {
  const repo = memoryRepo();
  const events: unknown[] = [];
  const deps: AppsDeps = {
    repo,
    events: { appendEventWithAudit: async (input) => (events.push(input), { ok: true, value: {} as never }) },
    authorize: async (actor, orgId, action) => orgId === ORG_UUID && (actor === admin || action === "organization.config.read"),
    now: () => new Date("2026-12-05T10:00:00Z"),
  };
  const call = async (method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; actor?: typeof admin | null } = {}) => {
    const init: RequestInit = { method, headers: { "content-type": "application/json", ...(opts.headers ?? {}) } };
    if (opts.body !== undefined) init.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    const req = new Request(`https://config.internal${path}`, init);
    const res = await handleAppsRoute(req, env, "req_1", opts.actor === undefined ? null : opts.actor, deps);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { repo, events, call };
}

const deployer = { "x-deploy-identity": "repo:fruitwork/fruit-pdf@refs/heads/main" };

describe("app registry (FC3)", () => {
  it("registers a valid manifest from the deploy identity, and re-registering the same one changes nothing", async () => {
    const { repo, call } = setup();
    const first = await call("PUT", "/v1/admin/apps/pdf/manifest", { body: manifest(), headers: deployer });
    expect(first.status).toBe(201);
    expect(first.body.data.changed).toBe(true);
    expect(first.body.data.app.routes.editor).toBe("https://fruit-pdf-web-stage.fruitwork.workers.dev/edit/{docId}?org={orgId}");
    expect(repo.apps.get("pdf")!.registeredBy).toBe(deployer["x-deploy-identity"]);
    expect(repo.apps.get("pdf")!.contractsVersion).toBe(CONTRACTS_VERSION);
    expect(repo.fileTypes.get("pdf")).toEqual([{ mime: "application/pdf", extensions: ["pdf"], opens: true, preview: "thumbnail" }]);

    const again = await call("PUT", "/v1/admin/apps/pdf/manifest", { body: { ...manifest(), name: "Fruit PDF" }, headers: deployer });
    expect(again.status).toBe(200);
    expect(again.body.data.changed).toBe(false);

    const renamed = await call("PUT", "/v1/admin/apps/pdf/manifest", { body: manifest({ name: "Fruit PDF 2" }), headers: deployer });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.changed).toBe(true);
    expect(repo.apps.get("pdf")!.name).toBe("Fruit PDF 2");
  });

  it("refuses without a deploy identity, and refuses an invalid manifest with every error, storing nothing", async () => {
    const { repo, call } = setup();
    expect((await call("PUT", "/v1/admin/apps/pdf/manifest", { body: manifest() })).status).toBe(401);
    const bad = await call("PUT", "/v1/admin/apps/pdf/manifest", { body: { ...manifest(), fruit: { icon: "🍑", color: "pink" }, routes: { pages: [] } }, headers: deployer });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("validation_failed");
    expect(bad.body.error.details.manifest.map((e: { path: string }) => e.path).sort()).toEqual(["fruit.color", "routes.editor"]);
    const wrongId = await call("PUT", "/v1/admin/apps/sample/manifest", { body: manifest(), headers: deployer });
    expect(wrongId.status).toBe(422);
    expect(wrongId.body.error.details.manifest).toEqual([{ path: "id", message: "must be sample, the app this route registers" }]);
    expect((await call("PUT", "/v1/admin/apps/pdf/manifest", { body: "{", headers: deployer })).status).toBe(400);
    expect(repo.apps.size).toBe(0);
  });

  it("lists apps publicly; one whose app worker the edge has not bound is unavailable", async () => {
    const { call } = setup();
    await call("PUT", "/v1/admin/apps/pdf/manifest", { body: manifest(), headers: deployer });
    await call("PUT", "/v1/admin/apps/sample/manifest", { body: manifest({ id: "sample", name: "Sample", bindings: {} }), headers: deployer });
    const unbound = await call("GET", "/v1/apps");
    const byId = Object.fromEntries(unbound.body.data.apps.map((a: { id: string }) => [a.id, a]));
    expect(byId.pdf.status).toBe("unavailable");
    expect(byId.pdf.reason).toBe("the edge has no APP_PDF binding in stage");
    expect(byId.sample.status).toBe("available");
    // FC4: its runner must be bound in jobs-worker too (the edge passes jobs-worker's RUNNER_* names).
    const noRunner = await call("GET", "/v1/apps", { headers: { "x-edge-app-bindings": "APP_PDF" } });
    expect(noRunner.body.data.apps.find((a: { id: string }) => a.id === "pdf")).toMatchObject({ status: "unavailable", reason: "jobs-worker has no RUNNER_PDF binding in stage" });
    const bound = await call("GET", "/v1/apps", { headers: { "x-edge-app-bindings": "APP_PDF,RUNNER_PDF" } });
    expect(bound.body.data.apps.find((a: { id: string }) => a.id === "pdf").status).toBe("available");
    const one = await call("GET", "/v1/apps/pdf");
    expect(one.body.data.app.manifest.id).toBe("pdf");
    expect(one.body.data.app.routes.pages[0].url).toBe("https://fruit-pdf-web-stage.fruitwork.workers.dev/envelopes");
    expect((await call("GET", "/v1/apps/nope")).status).toBe(404);
    expect((await call("POST", "/v1/apps")).status).toBe(405);
  });

  it("lets org members read enablement (on by default) and org admins turn an app off, with an audit event", async () => {
    const { call, events } = setup();
    await call("PUT", "/v1/admin/apps/sample/manifest", { body: manifest({ id: "sample", name: "Sample", bindings: {} }), headers: deployer });
    expect((await call("GET", `/v1/organizations/${ORG}/apps`)).status).toBe(401);
    const list = await call("GET", `/v1/organizations/${ORG}/apps`, { actor: member });
    expect(list.body.data.apps).toEqual([{ appId: "sample", name: "Sample", status: "available", enabled: true, updatedAt: null }]);
    expect((await call("PATCH", `/v1/organizations/${ORG}/apps/sample`, { actor: member, body: { enabled: false } })).status).toBe(404);
    expect((await call("PATCH", `/v1/organizations/${ORG}/apps/sample`, { actor: admin, body: { enabled: "no" } })).status).toBe(422);
    const off = await call("PATCH", `/v1/organizations/${ORG}/apps/sample`, { actor: admin, body: { enabled: false } });
    expect(off.status).toBe(200);
    expect(off.body.data.app.enabled).toBe(false);
    expect((events[0] as { event: { type: string; orgId: string } }).event).toMatchObject({ type: "app.disabled", orgId: ORG_UUID });
    const after = await call("GET", `/v1/organizations/${ORG}/apps`, { actor: member });
    expect(after.body.data.apps[0].enabled).toBe(false);
    expect((await call("PATCH", `/v1/organizations/${ORG}/apps/nope`, { actor: admin, body: { enabled: true } })).status).toBe(404);
    expect((await call("GET", `/v1/organizations/org_22222222222222222222222222222222/apps`, { actor: member })).status).toBe(404);
  });

  it("stores an app's tool catalog (FC5): deploy identity, manifest first, tools declared, every error, idempotent", async () => {
    const { repo, call } = setup();
    const tool = { name: "page_rotate", readOnly: false, description: "Rotate pages.", inputSchema: { type: "object", properties: { degrees: { type: "integer" } } } };
    const catalog = { catalogVersion: 1, app: "pdf", tools: [tool] };
    expect((await call("PUT", "/v1/admin/apps/pdf/catalog", { body: catalog })).status).toBe(401);
    expect((await call("PUT", "/v1/admin/apps/pdf/catalog", { body: catalog, headers: deployer })).status).toBe(404);
    await call("PUT", "/v1/admin/apps/pdf/manifest", { body: manifest(), headers: deployer });
    const noTools = await call("PUT", "/v1/admin/apps/pdf/catalog", { body: catalog, headers: deployer });
    expect(noTools.status).toBe(409);
    expect(noTools.body.error.code).toBe("conflict");

    const withTools = manifest({
      tools: { catalog: "https://fruit-pdf-web-{env}.fruitwork.workers.dev/tools.json", executors: ["cloud"] },
      jobs: { operations: [{ name: "tool", inputs: { min: 1, max: 1 }, outputs: ["files", "version", "document"] }] },
    });
    expect((await call("PUT", "/v1/admin/apps/pdf/manifest", { body: withTools, headers: deployer })).status).toBe(200);
    const bad = await call("PUT", "/v1/admin/apps/pdf/catalog", { body: { ...catalog, app: "sample", tools: [{ ...tool, name: "Rotate" }] }, headers: deployer });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.catalog.map((e: { path: string }) => e.path).sort()).toEqual(["app", "tools[0].name"]);
    expect((await call("PUT", "/v1/admin/apps/pdf/catalog", { body: "{", headers: deployer })).status).toBe(400);
    expect(repo.catalogs.size).toBe(0);

    const first = await call("PUT", "/v1/admin/apps/pdf/catalog", { body: catalog, headers: deployer });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ changed: true, catalog: { appId: "pdf", tools: 1 } });
    expect(repo.catalogs.get("pdf")!.registeredBy).toBe(deployer["x-deploy-identity"]);
    const again = await call("PUT", "/v1/admin/apps/pdf/catalog", { body: { tools: [tool], app: "pdf", catalogVersion: 1 }, headers: deployer });
    expect(again.status).toBe(200);
    expect(again.body.data.changed).toBe(false);
    const changed = await call("PUT", "/v1/admin/apps/pdf/catalog", { body: { ...catalog, tools: [tool, { ...tool, name: "page_delete" }] }, headers: deployer });
    expect(changed.status).toBe(200);
    expect(changed.body.data).toMatchObject({ changed: true, catalog: { tools: 2 } });
    expect((await call("GET", "/v1/admin/apps/pdf/catalog", { headers: deployer })).status).toBe(405);
  });
});
