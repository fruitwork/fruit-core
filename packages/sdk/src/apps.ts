import type { AppManifest, AppRegistration, PublicApp, PublicAppDetail, PublicOrgApp } from "@fruit/contracts/apps";

import type { RequestOptions, Transport } from "./transport.js";

/**
 * Fruit.work's app registry (FC3): the apps the launcher, the nav and the drive's Open with show,
 * and each org's enablement. `list` and `get` need no session. `register` is an app's deploy
 * step: build the client with the GitHub Actions OIDC token for the app's repository (audience
 * `fruit-core-<env>`) as its bearer. Maps to `apps/config-worker` through api-edge.
 */
export class AppsClient {
  constructor(private readonly transport: Transport) {}

  list(opts: RequestOptions = {}): Promise<{ apps: PublicApp[] }> {
    return this.transport.request<{ apps: PublicApp[] }>({ method: "GET", path: "/v1/apps" }, opts);
  }
  get(appId: string, opts: RequestOptions = {}): Promise<{ app: PublicAppDetail }> {
    return this.transport.request<{ app: PublicAppDetail }>({ method: "GET", path: `/v1/apps/${encodeURIComponent(appId)}` }, opts);
  }
  register(manifest: AppManifest, opts: RequestOptions = {}): Promise<AppRegistration> {
    return this.transport.request<AppRegistration>({ method: "PUT", path: `/v1/admin/apps/${encodeURIComponent(manifest.id)}/manifest`, body: manifest }, opts);
  }
  /** Every registered app and whether it is on in this org (on unless an admin turned it off). */
  listForOrg(orgId: string, opts: RequestOptions = {}): Promise<{ apps: PublicOrgApp[] }> {
    return this.transport.request<{ apps: PublicOrgApp[] }>({ method: "GET", path: `/v1/organizations/${encodeURIComponent(orgId)}/apps` }, opts);
  }
  /** Turn an app on or off for the org (org admins). */
  setForOrg(orgId: string, appId: string, enabled: boolean, opts: RequestOptions = {}): Promise<{ app: PublicOrgApp }> {
    return this.transport.request<{ app: PublicOrgApp }>({ method: "PATCH", path: `/v1/organizations/${encodeURIComponent(orgId)}/apps/${encodeURIComponent(appId)}`, body: { enabled } }, opts);
  }
}
