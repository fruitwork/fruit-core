# fruit-core-suite-platform (FC) — Implementation status

As-built ≠ intent. This file records what actually shipped, and every place the code departed from `design.md`.

| Milestone | State | PR |
|---|---|---|
| FC0 — the spec | ✅ done (FC-1 spec, FC-2 listing-ready) | #3, this PR |
| FC1 — import | ✅ done 2026-12-05 (FC-3): stage suites green (see "FC1 stage verification") | #6 (R2 bucket), #7, #9, #10 |
| FC2 — contracts release | merged (FC-4); ✅ once the `contracts-v0.1.0` tag's release run is green (WAITING W1) | #8 |
| FC3 — registry + launcher | ✅ done 2026-12-05 (FC-5): `apps-stage` green on main (4c5e043) | #11 |
| FC4 — generic jobs | ✅ done 2026-12-05 (FC-6): `apps-stage` and `jobs-stage` green on main (3cec8e4, [run](https://github.com/fruitwork/fruit-core/actions/runs/47498426124)) | #12 |
| FC5 — MCP gateway | ✅ done 2026-12-05 (FC-7): on stage after #13, `mcp-stage` 62/62 (tool_search lists drive and sample tools with app and executors; tool_call runs both), `mcp-conformance` 6/6, `jobs-stage` 29/29 | #13, #14 |
| FC6 — domain + one session | in progress (FC-8): `fwa_` app tokens and the console's hand-off to any app (#15, `app-tokens-stage` green); the `cloudflare-domain` stack attaches site, console, API and Fruit PDF hostnames per environment, and CORS, OAuth and checkout use them (#__PR__); it waits for `CLOUDFLARE_DOMAIN_TOKEN` (WAITING W8), then the `.fruit.work` cookie | #15, #__PR__ |
| FC7 — live-session relay | ✅ done 2026-12-05 (FC-9): an app's tab registers its tools with the document's DocRoom; `tool_call` relays to it (`target` auto/session/cloud), arguments validated in core, contracts 0.5.0; `apps-stage` green on main (98fca69: session-stage 14, app-tokens-stage 39, mcp-stage 62); fruit-pdf's editor answers since FP5 (fruitwork/fruit-pdf#13) | #16, #17, #18 |
| FC8 — credits | in progress (FC-10): part 1 (#19, #21), the ledger and jobs: monthly grant per plan, jobs hold their price and settle or get it back, 402 beyond the balance, balance and usage routes, contracts 0.6.0, `credits-stage` on stage; part 2 (#20), the Usage page; part 3 (#22), AI questions and assistant steps paid in credits (after #22 on stage: `apps-stage` green, `spaces-stage` 24/24, `ai-eval` 30/30 citations). Polar top-ups wait on a Polar product (WAITING) | #19, #20, #21, #22 |
| FC9 — site + docs | ✅ done 2026-12-05 (FC-11): live on stage and prod (912e5ef); stage `/apps/` lists Fruit PDF and Sample from the registry, `/apps/pdf/` has its own canonical and Open Graph URL, `/apps/nope/` is 404, the sitemap lists the app pages; prod pricing shows each plan's credits, prod `/apps/` is empty until fruit-pdf registers there | #23, this PR |
| FC10 — prod + close | in progress (FC-12): prod smoke 13/13 on prod and stage after the split (signing and the editor are fruit-pdf's); `load-stage` 10/10 on stage; a signed-in smoke (`prod-signed.mjs`, an API key of a smoke org) 15/15 on stage and a `prod-smoke` workflow that runs it on prod once the owner adds the key (WAITING W10); internal workers answer 404 on workers.dev and keep invocation logs off (#25); `prod-smoke` workflow green on main (be6190f); OWASP review of the suite's new surfaces, four findings fixed (this PR) | #25, this PR |

## Departures from the design

### Baseline tag

The brief asked for `cirrus-baseline` `baseline-v28` (Pagewell's). The registry resolves `cirrus-baseline@baseline-v28` to `baseline-v29`, its current tag; Fruit builds on v29. Differences v28→v29 that touch imported files are listed in `import/RECONCILE.md`.

### FC1 — the import (FC-3)

- **Three-way merge, not a copy.** Pagewell's files were merged onto the v29 bootstrap with Pagewell's own v28 bootstrap commit (`ef64264`) as the base, so v29's wiring stays and Pagewell's changes apply on top. Every non-identical file is listed in `import/RECONCILE.md`.
- **Sign leaves core in FC1, not FP4.** The e-sign contracts, repository, SDK client, edge facade and the three sign migrations were left out of the import (the generator now routes them to fruit-pdf); `250`, `251`, `301` stay reserved in the migrations manifest. Envelope routes 404 on core until fruit-pdf serves them (FP4) through `/v1/apps/pdf/*` (FC3).
- **No jobs binding until FC4.** `JOBS_WORKER` is unbound on the edge, ai-worker and mcp-worker; their code already answers 503 (or skips text extraction on upload) without it. Upload-time text extraction, `job_status` and `tool_call` are unavailable on stage until FC4. *FC4 binds it on the edge; FC5 binds it on mcp-worker; ai-worker stays unbound, and text extraction waits for the PDF runner (FP3).*
- **Empty tool catalog until FC5.** `@fruit/contracts/engine-tools` keeps its type but ships `[]`; `tool_search` finds nothing and `tool_call` refuses every name. `sign_request` and `pdf_run` are gone from MCP (11 tools). *FC5 replaces it with the registry's catalogs; `engine-tools` is deprecated.*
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
- **`mcp-stage` expects 11 tools.** Its `sign_request` and `pdf_run` checks became checks that `tool_search` finds no app tools yet, `tool_call` refuses an unknown tool, and `job_status` answers `unavailable` (FC3–FC5 bring them back from the registry). *FC5 replaced those with the sample app's tools through the registry.*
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
- **Open with matches by file extension.** Drive documents carry no MIME type; `appsOpeningFile` matches the name's extension against `fileTypes[].extensions`. It opens the app's editor in a new tab with no token hand-off: the `fwa_` session arrives in FC6. *FC6: Open with and the launcher's app pages now hand the tab an app token.*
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

### FC8 — credits (FC-10)

Part 1 (#19, #21): the ledger and jobs. Part 2 (#20): the Usage page. Part 3: AI. Polar top-ups wait on a Polar product (WAITING).

- **The ledger lives in metering's tables** (`metering_credit_accounts`, `_entries`, `_reservations`; migration `311_metering_credits`, context metering) and is keyed by the org's *public* id, as billing's entitlements are. Every change is one atomic D1 batch gated on the reservation (or a one-time close token), and writes an entry with the balance after it, so the ledger always adds up. `@saas/db/credits`; real-SQLite tests cover the grant, refusal beyond the balance, one reservation per job, settle (charged at most what was held, the rest back), release, closing once, housekeeping and usage.
- **The monthly grant tops up, it does not add.** The first time an org needs credits in a month (UTC) its balance is raised to the plan's grant, entitlement `credits.monthly_grant` (free 500, pro 5 000, business 25 000, enterprise unlimited → 1 000 000); a balance above the grant (purchases) is kept. Billing unreachable or no entitlement row (orgs assigned their plan before this change) → the free grant. The design's `credit_*` names are the metering-prefixed tables.
- **Prices come from the manifest** (`prices`, unit → credits, contracts since FC3): `job`, the camelCased operation (`page_ocr` → `pageOcr`), `inputPage` (the stored page counts) and `runnerSecond`. A job holds `job + operation + inputPage×pages + runnerSecond×300` before it is created and settles at the same prices with the runner's measured seconds (rounded up). An app that prices nothing (fruit-pdf today) holds nothing and never opens an account, so browser and live-session work, which make no jobs, never touch credits. The sample app is priced (job 2, inputPage 1, copies 3) so stage proves it.
- **Refunds.** A failed job (runner refusal, version conflict, lost share…), a canceled one, one the runner never started, and one the sweep finds lost get everything back; housekeeping also releases any reservation open past 2 hours. Retries keep the one reservation.
- **Beyond the balance: 402 `insufficient_credits`**, with how much the job needs and what the org has; no job is made. Credits that cannot be checked are a 503.
- **Reads in metering-worker.** `GET /v1/organizations/{org}/credits` (balance, grant and period, reserved, the last 20 entries; opens the account and applies the month's grant first) and `GET …/credits/usage?period=YYYY-MM` (settled work by app, and by member). Any member reads (`organization.metering.read`); who spent what (`byMember`, other people's entries' actor and ref) needs `organization.metering.write`. The edge routes both through the metering facade; Solo mode keeps them (one person's jobs spend credits too). `metering-worker` binds `BILLING_WORKER` for the grant.
- **billing-worker's internal allow-list lacked `jobs-worker`** (it had FC1's `pdf-jobs-worker`), so jobs' per-plan limits always fell back to the free tier. `jobs-worker` and `metering-worker` are added.
- **No `credits.*` audit events**; the ledger is the record (each entry names its app, member and job) and the Usage page shows it. BACKLOG row.
- **Usage is in the primary nav, not Settings.** The console already had `/orgs/{org}/usage` (metering summary and quota violations) beside Projects; the Credits card leads it: balance, held, monthly credits, the month's spending by app and (for admins) by member with names from the org's members, and the last 20 ledger changes. `@fruit/sdk` gains `metering.getCredits` and `getCreditUsage`.
- **Pagewell's daily AI quotas map onto credits (part 3).** A question (Ask, or a space's visitors), a space summary and an assistant step each cost 1 credit: held before the model is called, charged when the answer is given, back when it is not (model away, no documents, an answer cut off mid-stream). Out of credits is 402 `insufficient_credits` with no model call; a space's visitors get its usual "no more questions" answer, never the org's balance. The daily quotas (`ai.asks_daily`, `ai.agent_steps_daily`) stay as a ceiling on top: a quota is a per-day abuse guard, credits are the bill. Usage lists AI under the app `ai`. The assistant's tool calls in the browser stay free; only the model step is paid.
- **Top-ups wait for W9, and need a second bucket.** The grant tops the balance *up to* the plan's amount, so credits bought before the month ends would absorb the next grant. Purchases get their own balance (spent after the month's credits, never reset) when top-ups land: billing-worker's `POST …/credits/topups` opens a Polar checkout for a credit pack named in `POLAR_PRODUCT_MAP`, and a paid order (`order.paid`, idempotent on the order id) adds a `topup` entry.
- **Contracts 0.6.0**: `@fruit/contracts/credits` (prices, costs, grant period, the public shapes) and the `insufficient_credits` job error. Tag on W1.
- **Stage proof.** `tooling/e2e/credits-stage.mjs` (in `apps-stage.yml` after `jobs-stage`): a new org opens with its grant; echo costs 3, copies 6, fail nothing (its hold comes back); usage adds up by app and member; another org's member gets 404. The first post-merge run stopped at copies: it ran on echo's version 2, which stores no page count (BACKLOG), so it cost 5. The follow-up runs copies on a fresh upload; from the session, credits-stage 22, mcp-stage 62, conformance 6, app-tokens 39, session 14 passed on stage after #19.

### FC7 — live-session relay (FC-9)

- **The DocRoom is the relay.** An app's tab, already in the document's room (room ticket, FC1), sends `session.register {app, tools}`; the room keeps it on the socket's attachment (≤ 500 tools). `POST /internal/documents/{doc}/session/relay` (review-worker, never forwarded by the edge) picks the newest tab of the *same person* that registered that app and tool, sends it `session.call {callId, app, tool, args, timeoutMs}` and waits for `session.result` (30 s for a read-only tool, 60 s for a writing one, which may ask the person first; results ≤ 256 KiB). A tab closing answers its pending calls `session_closed`. Room state is in memory: a call in flight is lost if the room is evicted, which the timeout covers.
- **Same person only.** The design leaves whose tab may run an agent's call open; a relay reaches only tabs of the principal the agent acts for, and needs `files.read` (otherwise 404) and, for a writing tool, `files.write` (403). API keys and other non-user actors never reach a tab: for them every call is `no_session`.
- **Relay failures are 409 `conflict` with `details.session`** (`no_session`, `session_timeout`, `session_closed`, or the tab's own code, `tool_failed` when it gives none), because review-worker's errors are the standard codes; 404 still means no such document. mcp-worker turns them into the tool's error code.
- **`tool_call` gains `target`** (`auto` default, `session`, `cloud`). `auto` prefers a live tab when the tool lists the session executor and no `output` is asked for, and falls back to the cloud only on `no_session`; any other session failure is the answer (no silent re-run). With no tab and no cloud executor the answer is `session_required` ("Open this document in <app> first"). Results say which ran: `executor: "session" | "cloud"`.
- **Arguments are validated in core** (`validateToolArgs` in `@fruit/contracts/tools`, the JSON Schema subset catalogs use: type, enum, const, ranges, lengths, pattern, items, properties, required, additionalProperties; depth 8, at most 20 errors) before either path, so a bad call never reaches a tab or makes a job. Closes the BACKLOG row.
- **Contracts 0.5.0**: the room's `session.*` events and commands, `LiveSession`, the session limits, `validateToolArgs`. Tag on W1.
- **Stage proof.** The sample app's catalog now lists both executors. `tooling/e2e/session-stage.mjs` signs a person in, connects an MCP client by OAuth, opens a scripted WebSocket tab that registers the sample's tools, and checks: `target: session` and `auto` reach the tab, bad arguments never do, the tab's refusal is the answer, an API key runs in the cloud, and once the tab closes `auto` runs in the cloud and `session` answers `session_required`.

### FC6 — domain and one session (FC-8)

- **No `fruit.work` zone yet, so no shared cookie.** `fruit.work` does not resolve, and workers.dev is a public suffix: a cookie cannot span `fruit-core-web-console-next-stage.fruitwork.workers.dev` and `fruit-pdf-web-stage.fruitwork.workers.dev`. The hostnames and the `HttpOnly; Secure; SameSite=Lax` session cookie on `.fruit.work` wait for the zone (WAITING W8). Until then "sign in once" is the console's hand-off: the app's tab asks the console that opened it and gets an app token, so there is no second sign-in (Pagewell's editor flow, now for every app).
- **App tokens replace editor tokens, same limits.** `fwa_` tokens are minted from a session only (`POST /v1/auth/app-tokens {appId, orgId, documentId?}`), live at most 8 hours and never past the session, die with it, and are stored as hashes (`identity_app_tokens`, migration `310_identity_app_tokens`). New: each names one app, which must be registered, available and on in the org (404 otherwise; identity reads `apps_apps`/`apps_org_apps` from the same D1), and the document is optional. `identity_editor_tokens` is no longer read; tokens minted before the deploy stop working (at most 8 hours' worth, and Open mints a new one). Security events are `app_token.created` / `app_token.renewed`.
- **The design's mint route was `POST /v1/organizations/{org}/app-tokens`.** It is `POST /v1/auth/app-tokens` beside the renew route, as the editor tokens were: identity owns both, and the edge's org facades would otherwise need a new identity route. The pre-FC6 `POST /v1/auth/editor-tokens` (and `/renew`) still work; with no `appId` the old route mints for `pdf`, so fruit-pdf's deployed editor keeps working until it moves (fruit-pdf follow-up).
- **Edge scope adds the app.** A job may name only the token's own app (`app` in the body; no app is a 404 too). A token with a document keeps Pagewell's editor routes for it; a token without one gets the app's org-level routes only: list and create documents, and the app's own jobs. Everything else stays 404.
- **Revocation latency is the edge's actor cache (30 s)**, as for sessions and Pagewell's editor tokens: sign-out evicts the session token at once, and the app tokens minted from it stop within 30 s. The stage suite waits for it.
- **The console hands off to any app.** `useOpenInApp` opens the app's page (not `noopener`: the tab's hello comes back through `window.opener`) and replies to its hello with an app token, only to that origin and window. Open with uses it with the document; the launcher's app pages without one. The sidebar's app links still open plainly (BACKLOG).
- **Tests.** Pagewell's editor-token tests are ported (identity: mint, scope, 8 h, session expiry, sign-out, renewal; edge: routes, bodies, renew; db: storage) and extended with other app, unregistered app, an app turned off in the org, and the document-less scope. `tooling/e2e/app-tokens-stage.mjs` runs them on stage in `apps-stage.yml`.

### FC5 — MCP gateway (FC-7)

- **Catalogs are uploaded, not fetched.** The manifest's `tools.catalog` still names where the app publishes its catalog, but a Worker cannot fetch another Worker's workers.dev URL on the same account, so the app's deploy identity uploads the same document after its manifest: `PUT /v1/admin/apps/{appId}/catalog` (edge: same OIDC check as the manifest; config-worker: the app must be registered and declare `tools`). Core validates it with `@fruit/contracts/tools` (`{catalogVersion: 1, app, tools: [{name, readOnly, description, inputSchema}]}`, at most 500 tools and 512 KiB, every error with its path) and stores it whole (`apps_tool_catalogs`, migration `309_apps_tool_catalogs`); an identical upload changes nothing.
- **The gateway reads the registry from D1**, not through config-worker: mcp-worker already holds `PLATFORM_DB`. An app's tools are offered when it is available, on in the org, declares `tools`, and has a stored catalog; `cloud` only when jobs-worker binds `RUNNER_<ID>` (its `/health`) and the manifest declares the `tool` operation. Registry and catalogs are cached a minute per isolate; org choices are read on every call, so turning an app off hides its tools at once.
- **Cloud tools are the app's `tool` job.** A manifest whose tools list the cloud executor must declare `jobs.operations` `tool` with exactly one input (new manifest check). `tool_call {documentId, name, app?, arguments, output?}` (Pagewell's `tool`/`args` still accepted) creates `POST /jobs {app, operation: "tool", options: {tool, args}, output}` as the principal (read-only → `files`, otherwise `version`, or `document` on request), waits up to 20 s and returns a read-only tool's `result.json`. Two apps with one tool name need `app`. Session-only tools answer `session_required` until FC7. *FC7: they relay to a live tab.*
- **`tool_search` covers the drive's tools too** (`app: "drive"`, `executors: ["core"]`), as the design's done-when asks; `tool_call` sends a drive tool back to be called directly. Compact mode is unchanged: 9 drive tools + `tool_search` + `tool_call`.
- **Audit `actor: agent:<client>`.** `agent.tool_called` payloads carry `actor` and, for `tool_call`, the app tool's app and name (`appTool`); the description reads `called tool_call (sample:sample_stamp)`. Arguments are still never stored.
- **No new confirmations.** App tools keep Pagewell's rule: a writing tool saves a new version and keeps the old one, so it runs without a round-trip; `doc_share` still needs a person's approval.
- **mcp-worker binds `JOBS_WORKER`** on stage and prod (and depends on jobs-worker), so `job_status` works there too.
- **The stage proof is the sample app's catalog** (`tooling/e2e/fixtures/sample-tools.json`: `sample_byte_count`, `sample_stamp`), registered by `apps-stage.mjs` and run by the stub runner's new `tool` operation. `mcp-stage.mjs` and `mcp-conformance.mjs` now run in `apps-stage.yml` after `jobs-stage.mjs` on every main deploy. fruit-pdf's 111-tool catalog joins once its runner is deployed (fruit-pdf WAITING W4).
- **The first post-merge run stopped at `jobs-stage`:** its check named the sample's four FC4 operations, and FC5 added `tool` ([run](https://github.com/fruitwork/fruit-core/actions/runs/47507198652)). Fixed in the follow-up; the three suites were run against stage from the session and passed.
- **Contracts 0.4.0** (`@fruit/contracts/tools`, the manifest's `tool` rule); the packages, the crate and `CONTRACTS_VERSION` move together; released by `contracts-v0.4.0` after merge (WAITING W1).

### FC9 — site and docs (FC-11)

- **App pages are rendered by the site worker, not built.** `/apps/` and `/apps/<id>/` read the registry's public listing (`GET /v1/apps`, cached 5 minutes) on request, so an app registered after the site's deploy has its page at once; the sitemap adds them the same way. Every manifest field is escaped and only `https` help links are linked. When the registry cannot be read, the pages say so (503 for an app page) and the smoke check fails. The site uses `global_fetch_strictly_public` to reach api-edge's public URL.
- **No job prices on app pages.** The registry's public listing has no `prices`; pages say jobs are priced by the app and shown under Usage. Publishing prices would be a contracts change (BACKLOG).
- **The local-copy page documents download and upload, not a CLI.** The design pointed at the desktop CLI's `mcp --root`; that tool carries a mark the site must not show, so the page covers taking a copy from the drive and bringing it back (an upload is a new document; the editor's Save adds a version). A synced desktop connector stays in BACKLOG.
- **Prod's registry is empty** until fruit-pdf registers there, so prod's `/apps/` lists no app yet; the smoke check asserts the list rendered, not that it has an entry.

### FC10 — prod and close (FC-12)

- **Prod smoke follows the split.** Pagewell's smoke checked a signing link on core and an editor named "Fruit.work editor" with `fruit-core_web_bridge_bg.wasm`; signing is fruit-pdf's (FP4) and the editor is `Fruit PDF editor` with `fruit_pdf_bridge_bg.wasm`. Core's smoke checks the public app registry instead of signing, the editor by its new names, and the site's credits and `/apps/`; still 13 checks. A signing-link check belongs in fruit-pdf's smoke (FP8).
- **Signed in on prod as an API key, not a person.** Prod sends sign-in codes only by email, so the signed-in smoke runs as a builder key of a smoke organization the owner creates (WAITING W10), from repository secrets; it leaves the organization as it found it (the document is trashed). On stage it mints its own key (`--mint`).
- **`load-stage` had imported the editor's fixture** from `apps/editor-web`, which moved to fruit-pdf; core's suites now share `tooling/e2e/fixtures/pdf.mjs`.

## OWASP review of FC3–FC9 (FC10, 2026-12-05)

A review independent of the code's author read the registry and deploy identity, generic jobs, the MCP gateway, app tokens, the live-session relay, credits and the site. Pagewell's findings #10 (invocation logs off) and #13 (no internal worker on workers.dev) were re-checked on every worker's config and live on stage and prod.

| # | Finding | OWASP | Status |
|---|---|---|---|
| 1 | An app token kept working, and renewed itself, after an admin turned its app off in the org (the switch was checked only at mint) | A01 | **Fixed**: identity re-checks the app is on at every resolve (fail closed) and renewal; within the edge's 30 s actor cache |
| 2 | Anyone who could read a job's *first* input saw the job and downloaded result files built from all its inputs | A01 | **Fixed**: a job is visible to its creator or to someone who reads *every* input; a document's job list is filtered the same way |
| 3 | A streamed answer the client dropped just before `done` was free and not counted against the daily questions | A04 | **Fixed**: a delta's write never fails the answer; it is finished, charged and recorded before `done` is written, whoever is still reading |
| 4 | A tab let into the live room on one app's token could register tools as another app and receive that app's relayed calls | A01/A08 | **Fixed**: the edge passes the token's app (`x-actor-app`, set by the edge only); the room ticket carries it and a register for any other app is ignored |
| — | Deploy identity pins the repository name, not `repository_id`; any workflow on `main` may register | — | Accepted (informational): the app's repository is ours; BACKLOG |

Checked and sound: GitHub OIDC (RS256 with `kid`, fixed JWKS URL, issuer/audience/expiry, repo and `refs/heads/main`, path app = manifest id, header only from the edge); manifest validation (https templates, bounded fields, integer prices); the edge's app-token scoping (prefix and `Bearer` parsing match identity's, dot segments and `%2f` refused, nested document ids checked, `/jobs` only for the token's own app); jobs read and write as the person through files-worker, R2 keys checked against the org, results always downloads with `nosniff`; credits change in one D1 batch keyed by reservation or close token, `CHECK (balance >= 0)` and unique `(org_id, ref)` stop double-spend; MCP validates arguments, respects the org's app switch, confirmations single-use per principal, the relay is same-person with access re-checked; the site escapes every registry field and links only https.

