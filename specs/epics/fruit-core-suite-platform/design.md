# fruit-core-suite-platform — design

Fruit.work is a suite: one platform (`fruit-core`) and apps that plug into it (`fruit-pdf` first). This document is the platform's design. It is derived from Pagewell at `d0dcc906862d56b7b2b0ce269b1d725ecd00ab2e`; everything Pagewell does keeps doing it, and where this design and Pagewell's as-built record (`IMPLEMENTATION-STATUS.md` D-numbers, `GAPS.md`, `BACKLOG.md`) differ, the as-built behaviour wins and the difference is noted here.

```mermaid
flowchart LR
  subgraph Browser
    Launcher["console + launcher\napp.fruit.work"]
    PdfEditor["fruit-pdf editor\npdf.fruit.work/edit/:doc"]
    SignPage["fruit-pdf signing page\nsign.fruit.work/s/:token"]
  end
  Agents["MCP clients"]
  subgraph core["fruit-core"]
    Edge["api-edge\napi.fruit.work"]
    Platform["identity · membership · policy · config · events/audit\nmetering · billing (Polar) · notifications · webhooks · admin"]
    Files["files-worker"]
    Review["review-worker + DocRoom"]
    AI["ai-worker"]
    MCP["mcp-worker = gateway"]
    Jobs["jobs-worker"]
    Registry["apps registry"]
    Credits["credits ledger"]
    CoreDB[("core D1")]
    R2[("R2 org/<orgId>/…")]
  end
  subgraph pdf["fruit-pdf"]
    PdfApp["pdf-app-worker"]
    Runner["pdf-runner-worker\nPdfRunner Container"]
    PdfDB[("pdf D1")]
  end
  Launcher --> Edge
  PdfEditor --> Edge
  PdfEditor <--> Review
  SignPage --> PdfApp
  Agents --> MCP
  Edge --> Platform & Files & Review & AI & Jobs & Registry
  Edge -- "service binding /apps/pdf/*" --> PdfApp
  MCP --> Files & Jobs & AI & Registry
  MCP -- "live session" --> Review
  Jobs -- "RUNNER_PDF" --> Runner
  Jobs --> Credits
  PdfApp --> PdfDB
  PdfApp -- "app SDK via service bindings" --> Files & Jobs & Platform
  Files --> CoreDB & R2
```

## 1. The resource model

### 1.1 Reused from Pagewell, unchanged (core D1)

Every Cirrus table (migrations `000`–`190`: identity, memberships, events/audit, projects, security events, API keys, config/flags, webhooks, metering, billing, notifications, support actions, entitlements, integrations) and every Pagewell table that is not PDF-specific moves as-is, with its id prefix and its `org_id` scope:

| Migration (Pagewell) | Tables | Owner worker |
|---|---|---|
| `200_files_core`, `210_files_sharing`, `230_files_link_lockout`, `305_files_upload_keys` | folders, documents (`doc_`), versions, grants (`grt_`), links (`lnk_`), guests, link lockout, upload keys | files-worker |
| `220_jobs_core`, `280_jobs_edit_ops`, `306_jobs_tool_op` | jobs (`job_`), job results | jobs-worker (generic since FC4; `op` is a string the app's catalog defines) |
| `240_review_core` | threads (`thr_`), comments, review requests | review-worker |
| `260_mcp_core`, `261_mcp_oauth`, `262_mcp_key_settings`, `302_mcp_confirmation_approval`, `303_mcp_oauth_code_family` | MCP clients, OAuth codes/tokens, per-key settings, confirmations | mcp-worker |
| `270_ai_core` | chunks, asks, agent steps (with version provenance) | ai-worker |
| `290_spaces_core`, `304_spaces_view_time` | spaces, space docs, visitor views | ai-worker / files-worker (as Pagewell) |
| `300_identity_editor_tokens` | editor tokens → **app tokens** (FC6) | identity-worker |

Migrations `250_sign_core`, `251_sign_sender`, `301_sign_otp_limits` (envelopes, signers, fields, evidence, OTP limits) **leave core** for fruit-pdf's own D1. Core keeps their numbers reserved (a `250`/`251`/`301` gap is documented in the migrations manifest) so the ordering of the rest is unchanged.

R2 keys stay `org/<orgId>/doc/<docId>/v/<n>.<ext>` (generalised from `.pdf` to the version's extension), thumbnails and text alongside.

### 1.2 New in core

```
apps                              -- the app registry (FC3)
  id            text   pk          manifest id, ^[a-z][a-z0-9-]{1,30}$ (e.g. "pdf")
  name          text               display name (PDF_APP_NAME for "pdf")
  manifest      json               the validated fruit-app.yaml, as JSON
  manifest_hash text               sha256 of the canonical JSON
  contracts_v   text               @fruit/contracts version the manifest was validated against
  status        text               available | unavailable (binding missing) | refused
  registered_by text               the deploy identity that registered it
  updated_at    integer

app_file_types                    -- derived from manifests; one row per (app, mime)
  app_id, mime, extensions json, opens integer, preview text

org_apps                          -- per-org enablement (default: every available app on)
  org_id, app_id, enabled integer, updated_at

credit_accounts                   -- one per org (FC8)
  org_id pk, balance integer, plan_grant integer, grant_period text, updated_at

credit_entries  (cre_…)           -- append-only ledger
  id, org_id, kind (grant|topup|reserve|settle|release|refund|adjust),
  amount integer, app_id, actor, ref (job_/ask_/polar order), created_at

credit_reservations (crr_…)
  id, org_id, app_id, ref, amount integer, state (open|settled|released), expires_at
```

Live sessions (FC7) are **not** a table: they live in the document's `DocRoom` Durable Object memory and die with the socket. App tokens reuse `300_identity_editor_tokens` with two added columns (`app_id`, `scope`) and the `fwa_` prefix.

### 1.3 Tenancy

Every row above carries `org_id`; every R2 key starts `org/<orgId>/`; every Durable Object id is derived from `orgId` (+ `docId` / `jobId`); every container job, AI request and MCP session is scoped to one org. App workers never bind core's D1: they call core over service bindings with an `fwa_` token or a signed service assertion that names the org. Cross-org isolation tests cover every route (Pagewell's suites already do this for its routes; new routes add theirs in the same PR).

## 2. The API, the contracts and the app SDK

### 2.1 Routes (behind api-edge, envelopes `{ data, meta }` as in Cirrus)

Everything Pagewell's edge serves moves unchanged (drive, sharing, links, review, ask, spaces, MCP admin, jobs, members, settings, billing). Envelope routes move to fruit-pdf and are reached as `/v1/apps/pdf/*` (edge → `APP_PDF` service binding). New:

```
GET    /v1/apps                                      registry: available apps (launcher, nav, Open with)
GET    /v1/apps/{appId}                              one app's public manifest view
PUT    /v1/admin/apps/{appId}/manifest               register/replace; only the app's deploy identity (FC3)
GET    /v1/organizations/{org}/apps                  per-org enablement
PATCH  /v1/organizations/{org}/apps/{appId}          enable/disable (org admin)
ANY    /v1/apps/{appId}/*                            proxied to the app worker with an fwa_ token for the caller
POST   /v1/organizations/{org}/app-tokens            mint fwa_ (app, org, optional doc); 8 h, dies with the session (FC6)
GET    /v1/organizations/{org}/credits               balance, grant, open reservations (FC8)
GET    /v1/organizations/{org}/credits/usage         per app and per member
POST   /v1/organizations/{org}/credits/topups        Polar checkout (billing-worker)
```

Jobs keep Pagewell's routes; the body's `op` is validated against the catalog of the app named by `app` (default `pdf` for Pagewell-compatible clients during FC4–FP3).

### 2.2 Versioned contracts (FC2)

| Artefact | What it holds | Consumed by |
|---|---|---|
| `@fruit/contracts` | wire types + zod schemas for every route, the `fruit-app.yaml` schema, tool catalog schema, job/credit types | core workers, apps, CI manifest validation |
| `@fruit/sdk` | typed client for the edge (Pagewell's `packages/sdk`, renamed) | console, e2e, apps |
| `@fruit/app-sdk` | server helpers for app workers (verify `fwa_`, call files/jobs/platform over bindings), `/ui` (the console's components), `/host` (JS side of `fruit-host`) | app workers and app pages |
| `fruit-host` crate | the Rust trait every app bridge implements (`open_bytes`, `save`, `is_dirty`, `automation(call)`, `events`, `brand(HostBrand)`, `navigate`/`find`/`view_state`, `capabilities`) | `fruit-pdf-bridge` (first), future bridges |

Published on a `contracts-v*` tag as a GitHub release: `fruit-contracts-<v>.tgz`, `fruit-sdk-<v>.tgz`, `fruit-app-sdk-<v>.tgz` (`pnpm pack`), `SHA256SUMS`, and the tag itself for the crate's Cargo git dependency. Apps pin by URL + integrity in `package.json` and `fruit-core.pin.json` (the pattern Pagewell's D6 uses for the editor bundle). Semver; a breaking change is a major bump with a paired app PR. Apps never point at an unreleased core commit.

### 2.3 The manifest (`fruit-app.yaml`, FC3)

Fields: `id`, `name`, `fruit {icon, color}`, `fileTypes[] {mime, extensions, opens, preview}`, `routes {editor, pages[]}` (env-templated), `bindings {app, runner}` (worker names per env), `tools {catalog, executors[cloud|session]}`, `prices {runnerSecond, ocrPage, …}`, `permissions[]`. The app's CI validates it against `@fruit/contracts` and registers it on deploy through `PUT /v1/admin/apps/{id}/manifest`, which only that app's deploy identity may call. Core refuses (and the console and gateway hide) an app whose manifest fails validation or whose `bindings` are missing in the environment; the app is marked `unavailable` instead of breaking core.

### 2.4 Service bindings

All workers are on the `fruitwork` Cloudflare account. Core's edge binds `APP_<ID>` per registered app; jobs-worker binds `RUNNER_<ID>`. Binding names are declared per environment in `intent.yaml`; a deploy-time check fails a core deploy that names a missing app worker (FC-A).

## 3. The console, the launcher and the site

- **Console (`app.fruit.work`)** keeps every Pagewell console surface that is not PDF-specific: drive, share dialog, version history, members, guests, sharing policy, AI settings, MCP & API, storage and usage, billing, audit, Spaces, review requests, help links. It says `Fruit.work`, never Pagewell.
- **Launcher (FC3)**: an app grid (fruit icon + name from manifests), "Recent across apps", "New ▸ <app>", and the drive's "Open with" and file icons from `app_file_types`.
- **App nav entries** come from `routes.pages` (for PDF: Envelopes, Tools on `pdf.fruit.work`). Pagewell's envelope pages and "Run a tool" forms leave the console (moved to fruit-pdf).
- **Settings → Usage** shows credits per app and per member (FC8).
- **Site (`fruit.work`)**: the suite landing, per-app pages generated from manifests, MCP docs ("Add to Claude"), the local-copy help page (`pdfcraft-cli mcp --root <folder>` in Claude Desktop), pricing; sitemap and Open Graph from PW-88.
- Hostnames (if the zone is on the `fruitwork` account): site `fruit.work`/`stage.fruit.work`; console `app.`/`stage-app.`; edge + MCP `api.`/`stage-api.`; PDF app `pdf.`/`stage-pdf.`; signing `sign.`/`stage-sign.`. Single-level subdomains for Universal SSL. Otherwise workers.dev until the zone exists (WAITING).

## 4. Events, secrets and integrations

- **Session (FC6)**: one `HttpOnly; Secure; SameSite=Lax` session cookie on `.fruit.work` (prod) with distinct names on stage, closing Pagewell's editor-session gap (D3/PW-51). `fwa_` app tokens replace `pwe_` with the same limits: 8 h, die with the session, edge-scoped to one app, one org and optionally one document.
- **MCP gateway (FC5)**: Pagewell's OAuth 2.1 authorization server (D28), CIMD (PW-109), consent page and API keys with per-key confirmation switch (D29) move as-is. Compact mode: ~10 core tools + `tool_search` + `tool_call`. `tool_call` checks role, grants and the org's AI/MCP switches, reserves credits, runs in the cloud (jobs → app runner) or in a live session, keeps Pagewell's confirmation rules, and audits with `actor: agent:<client>`.
- **Live-session relay (FC7)**: an editor tab joins the document's `DocRoom` and registers `{appId, docId, executor: session, tools[]}`. `tool_call` with `target: session|auto` relays to the same user's tab only; arguments are validated against the catalog schema before relay; destructive steps confirm in the tab; `auto` falls back to cloud when no tab is open.
- **Credits (FC8)**: reserve before work, settle after, refund on failure; monthly free grant per plan; top-ups through Polar (billing-worker); browser and session execution are free and never blocked on credits; Pagewell's daily AI quotas map onto credits.
- **Audit events** (events-worker): `app.registered`, `app.refused`, `app.enabled|disabled`, `app_token.minted|revoked`, `mcp.tool_called` (with app + executor), `live_session.joined|left|relayed`, `credits.granted|reserved|settled|released|topped_up`. Webhooks expose the same names.
- **Secrets**: brokered `CLOUDFLARE_API_TOKEN` (workers-deploy), `CLOUDFLARE_D1_TOKEN` (d1-edit) from the `fruitwork` connection; runtime secrets (OAuth client secrets, `SECRET_ENCRYPTION_KEY`, `OAUTH_STATE_SECRET`, Polar) are **generated new** for Fruit per Pagewell's runbooks, never copied. Containers Edit stays with fruit-pdf's runner deploy (`deployTokenEnv`, PW-76).
- **Platform choices carried from Pagewell**: jobs on Durable Object alarms, not Queues; Ask scored in D1, not Vectorize (the brokered token lacks both powers); `first-primary` D1 reads where revocation must apply at once (PW-101); CSP nonces for console scripts and styles (PW-100, PW-111).

## 5. Out of scope

Real-time co-editing; qualified signatures; desktop and mobile apps; a synced desktop connector (BACKLOG; the local-copy help page documents `pdfcraft-cli mcp` instead); moving Pagewell's users or data (a deferred BACKLOG item with what export/import would need); data leaving Cloudflare except to an admin-enabled BYOK provider (BYOK itself still open); Office → PDF (deferred with Pagewell's reason); a second app (the `fruit-host` trait is written so a PhotoCraft bridge can implement it next).

## 6. The alternative rejected

**One repository with two deployables** (keep Pagewell's monorepo, add an `apps/` boundary). Rejected: the brief requires two products with their own workspaces and release cadence, and a monorepo lets an app import core internals or bind core's D1 without anyone noticing. Two repos make the contract boundary physical — an app can only use what a released `contracts-v*` exposes — at the cost of a release step and pin bumps (FC-B).

**Proxying app pages through the console (Next.js) instead of separate app hostnames.** Rejected: the editor ships a ~10.7 MB brotli wasm bundle with its own CSP and caching (D5–D7); putting it behind the console's OpenNext worker would couple their deploys and budgets. One cookie on `.fruit.work` gives the same seamlessness.
