# fruit-core-suite-platform (FC) — Implementation status

As-built ≠ intent. This file records what actually shipped, and every place the code departed from `design.md`.

| Milestone | State | PR |
|---|---|---|
| FC0 — the spec | ✅ done (FC-1 spec, FC-2 listing-ready) | #3, this PR |
| FC1 — import | ✅ done 2026-12-05 (FC-3): stage suites green (see "FC1 stage verification") | #6 (R2 bucket), #7, #9, #10 |
| FC2 — contracts release | merged (FC-4); ✅ once the `contracts-v0.1.0` tag's release run is green (WAITING W1) | #8 |
| FC3 — registry + launcher | ✅ done 2026-12-05 (FC-5): `apps-stage` green on main (4c5e043) | #11 |
| FC4 — generic jobs | in review (FC-6) | FC-6 PR |
| FC5 — MCP gateway | | |
| FC6 — domain + one session | | |
| FC7 — live-session relay | | |
| FC8 — credits | | |
| FC9 — site + docs | | |
| FC10 — prod + close | | |

## Departures from the design

### Baseline tag

The brief asked for `cirrus-baseline` `baseline-v28` (Pagewell's). The registry resolves `cirrus-baseline@baseline-v28` to `baseline-v29`, its current tag; Fruit builds on v29. Differences v28→v29 that touch imported files are listed in `import/RECONCILE.md`.

### FC1 — the import (FC-3)

- **Three-way merge, not a copy.** Pagewell's files were merged onto the v29 bootstrap with Pagewell's own v28 bootstrap commit (`ef64264`) as the base, so v29's wiring stays and Pagewell's changes apply on top. Every non-identical file is listed in `import/RECONCILE.md`.
- **Sign leaves core in FC1, not FP4.** The e-sign contracts, repository, SDK client, edge facade and the three sign migrations were left out of the import (the generator now routes them to fruit-pdf); `250`, `251`, `301` stay reserved in the migrations manifest. Envelope routes 404 on core until fruit-pdf serves them (FP4) through `/v1/apps/pdf/*` (FC3).
- **No jobs binding until FC4.** `JOBS_WORKER` is unbound on the edge, ai-worker and mcp-worker; their code already answers 503 (or skips text extraction on upload) without it. Upload-time text extraction, `job_status` and `tool_call` are unavailable on stage until FC4. *FC4 binds it on the edge; ai-worker and mcp-worker stay unbound until FC5, and text extraction waits for the PDF runner (FP3).*
- **Empty tool catalog until FC5.** `@fruit/contracts/engine-tools` keeps its type but ships `[]`; `tool_search` finds nothing and `tool_call` refuses every name. `sign_request` and `pdf_run` are gone from MCP (11 tools).
- **The editor origin is fruit-pdf's** (`fruit-pdf-web-<env>`, fruit-pdf design §2) in the edge's CORS, the console, review-worker and the site.
- **Brand check forbids Pagewell** as well as ArtCraft and PdfCraft (`pnpm brand:check`).
- **Migration checksums `200`–`306` recomputed** after the comment renames; none was ever applied to fruit-core's D1 (FC-K).

## Inherited departures (Pagewell as-built, kept)

Pagewell's D-numbered departures that concern core-owned code are kept as built; the list is in `inherited-departures.md` (generated in FC0 from Pagewell's `IMPLEMENTATION-STATUS.md`).

### FC1 stage verification (2026-12-05)

Run from a cloud session against `fruit-core-api-edge-stage.fruitwork.workers.dev` after #7 deployed:

| Suite | Fruit.work | Pagewell |
|---|---|---|
| `drive-stage.mjs` | 44/44 | 44 |
| `sharing-stage.mjs` | 47/47 | 47 |
| `review-stage.mjs` | 30/30 | 30 |
| `mcp-stage.mjs` | 50/50 | 51 (with `pdf_run` and `sign_request`) |
| `mcp-conformance.mjs` | 6/6 | 6 |
| `ai-eval.mjs` | 30/30 citations (100%, target 90%), median 1.8 s | ≥ 90% |
| `spaces-stage.mjs` (new) | 24/24 | spaces-live through the editor (moved to fruit-pdf) |

Cross-org isolation is asserted in each suite (another org's key/session gets `not_found` on every imported route the suite touches).

- **The e2e defaults followed the editor's move.** `drive-stage` and `prod-smoke` defaulted to `fruit-core-editor-web-*` (and prod-smoke to Pagewell's workers.dev subdomain); both now use `fruit-pdf-web-<env>` on `fruitwork`. The site's smoke grepped for the old editor origin and failed after #7; fixed in #9.
- **`mcp-stage` expects 11 tools.** Its `sign_request` and `pdf_run` checks became checks that `tool_search` finds no app tools yet, `tool_call` refuses an unknown tool, and `job_status` answers `unavailable` (FC3–FC5 bring them back from the registry).
- **First deploy race.** On #7's merge, ai-worker and review-worker deployed in parallel with the new files-worker and Cloudflare refused their `FILES_WORKER` binding (10143). One re-run of the failed jobs cleared it; files-worker exists on stage and prod now.

### FC2 — contracts release (FC-4)

- **Renamed in place.** `@saas/contracts` and `@saas/sdk` became `@fruit/contracts` and `@fruit/sdk` in every importer (349 files); the other `@saas/*` workspace packages keep their names, as nothing outside core consumes them.
- **Source in the workspace, `dist` in the tarball.** Inside the monorepo the packages still export `src/*.ts`; `publishConfig.exports` points the packed tarballs at the built `dist/*.js` and `.d.ts`, so apps get compiled ESM with types.
- **`@fruit/contracts` is a peer of `@fruit/sdk` and `@fruit/app-sdk`.** An app installs all three tarballs from one release; a regular dependency would send npm to a registry that does not have them.
- **`@fruit/app-sdk/ui` ships the console's design tokens, not its React components.** The console's components are tied to its Tailwind and Radix setup; tokens plus `themeCss()` let app pages match without that weight. Components can join in a minor release when an app needs them.
- **`fruit-host` has no dependencies.** Tool inputs and outputs cross it as JSON text, so each bridge picks its own JSON library. Its names mirror `@fruit/app-sdk/host` one to one (`HOST_PROTOCOL = 1`).
- **Consumer check runs on PRs too.** `release-contracts.yml` packs and installs the tarballs locally on any PR that touches them, and from the release URLs on a tag. Integrity is checked against both `SHA256SUMS` and npm's lockfile.

### FC3 — app registry, manifest validation, launcher (FC-5)

- **The registry lives in `config-worker`**, not a new worker: it is configuration, it shares config's D1 access and policy checks, and the edge already routes to it. Tables are `apps_apps`, `apps_file_types` and `apps_org_apps` (migration `307_apps_registry`, context `apps`), named with the context prefix like every other table.
- **The manifest crosses the wire as JSON.** `fruit-app.yaml` stays the app repo's file; the app's CI parses it, validates it with `validateAppManifest` from `@fruit/contracts` and PUTs the JSON. Core validates again and reports every error at once (`422 validation_failed`, `details.manifest[] {path, message}`); a refused manifest is never stored, so it is never shown.
- **Deploy identity is a GitHub Actions OIDC token** (issuer `token.actions.githubusercontent.com`, audience `fruit-core-<env>`, RS256 against GitHub's JWKS, `ref` = `refs/heads/main`). `APP_DEPLOYERS` (a wrangler var per env) says which repository may register which app id: stage lets fruit-core register `sample`, prod lists only `pdf`. The edge verifies the token and passes `x-deploy-identity` (`repo:<repo>@<ref>#<sha12>`) to config-worker; a client-sent `x-deploy-identity` is dropped.
- **`app.registered` / `app.refused` are structured logs, not audit events.** The audit table is org-scoped and registration belongs to no org. Org enable/disable is audited (`app.enabled` / `app.disabled`).
- **Availability is computed per request.** The edge sends the names of its `APP_*` / `RUNNER_*` bindings (`x-edge-app-bindings`); an app whose declared `bindings.app` is not bound reads `unavailable` with a reason, and the console hides it. The `RUNNER_*` check moves to jobs-worker in FC4.
- **Apps are on by default per org.** `apps_org_apps` stores only the overrides an admin sets (`PATCH /v1/organizations/{org}/apps/{appId}`).
- **Open with matches by file extension.** Drive documents carry no MIME type; `appsOpeningFile` matches the name's extension against `fileTypes[].extensions`. It opens the app's editor in a new tab with no token hand-off: the `fwa_` session arrives in FC6.
- **Launcher is `/orgs/{slug}/apps`** (grid plus the per-org toggles for admins); each app's `routes.pages` become a sidebar section of external links. "Recent across apps" and "New ▸ <app>" are deferred (BACKLOG): they need per-app document kinds, which arrive with fruit-pdf's manifest (FP2).
- **Contracts 0.2.0.** The registry types join `@fruit/contracts` (`./apps`), so the packages, the crate and `CONTRACTS_VERSION` move to 0.2.0 together (the release check now also reads `CONTRACTS_VERSION`). It is released by its own `contracts-v0.2.0` tag after merge (WAITING W1).
- **Stage proof runs in GitHub Actions** (`apps-stage.yml`, after CI on `main`, or by hand), because only a workflow can mint the OIDC token: it registers the sample (`tooling/e2e/fixtures/sample-app.json`), checks the refusals, the public listing the launcher and Open with read, and per-org enablement.

### FC4 — generic jobs-worker (FC-6)

- **A job names an app.** `POST /jobs {app, operation, documentIds, version?, options?, output?}`; the operation must be one the app's registered manifest declares in the new `jobs.operations[]` (`name`, `inputs {min, max}`, `outputs` of `version`/`document`/`files`). The PDF operation list left `@fruit/contracts/jobs`; fruit-pdf's manifest carries it (FP2).
- **The registry is checked in jobs-worker,** from the shared D1 (`apps_apps`, `apps_org_apps`): an unknown app or operation is `422`, an app the org turned off is `404` like any other miss. The drive still decides who may run it.
- **The runner protocol is generic** (`@fruit/contracts/runner`, `@fruit/app-sdk/runner` `serveRunner`): `POST /run` with an `x-fruit-run` request header, inputs back to back in the body, outputs described in `x-fruit-outputs`; 5xx or no answer is retried, 4xx is final with the runner's code. `text.json` is the one output name with a meaning (stored as the document's text).
- **Runners are `RUNNER_<ID>` service bindings on jobs-worker.** jobs-worker's `/health` lists them; the edge passes them on, so an app whose runner is not bound reads `unavailable` ("jobs-worker has no RUNNER_X binding in <env>") and POST /jobs answers `503 runner_unavailable`.
- **A deploy that binds a missing app worker fails** (`tooling/deploy/app-bindings.mjs`, jobs-worker's preDeploy); `fleet-stubs.mjs` never places a placeholder for `APP_*`/`RUNNER_*`.
- **The stage proof is a stub runner** (`apps/stub-runner-worker`, `fruit-core-stub-runner-worker-stage`, bound as `RUNNER_SAMPLE`) with echo/copies/stats/fail; `tooling/e2e/jobs-stage.mjs` runs after `apps-stage.mjs` in `apps-stage.yml`. The drive is still PDF-only, so the stub returns PDF bytes.
- **Options are cleared when a job ends** (`options_json = '{}'`), not field by field: core no longer knows which fields an app's options hold.
- **Result files download as attachments**, never inline: core cannot vouch for an app's output types.
- **Sign-complete left core.** The route that finished an envelope job belongs to fruit-pdf (FP4).
- **One upload key per job output** (`job:<id>:<i>`), so a retried job never makes a second copy.
- **Migration `308_jobs_generic`** rebuilds `jobs_jobs` with `app_id` (existing rows become `pdf`) and a free-form operation (1–40 characters).
- **Contracts 0.3.0.** Jobs and the runner protocol change the published types, so the packages, the crate and `CONTRACTS_VERSION` move together; released by `contracts-v0.3.0` after merge (WAITING W1).
- **`reuse.test.ts` folded into `runner.test.ts`** (the warm per-org instance is checked there).
