# fruit-core-suite-platform — backlog (deferred)

Deferred work carried from Pagewell's GAPS/BACKLOG at `d0dcc906`, with Pagewell's reason, plus Fruit's own deferrals.

| Source | Row | Summary |
|---|---|---|
| GAPS | "Groups" in the share dialog | No group model; people one by one |
| GAPS | The drive checks the edit lease on save | not done; 409 version check suffices |
| GAPS | Vectorize index | differently: exact scoring in D1 (D30) |
| GAPS | BYOK model keys | open: Workers AI only |
| GAPS | AI on/off and retention settings per org ⚠ | open; on/off shipped in PW-93, retention not |
| GAPS | A conversation history kept on the server | differently: kept in editor session only |
| GAPS | Visitors proving who they are | differently: typed name + random browser id |
| BACKLOG | Drive#1 | Sharing with groups (if asked for) |
| BACKLOG | AI#1 | AI settings: retention and BYOK provider keys |
| BACKLOG | AI#2 | Server-side conversation history (only if cross-device resume wanted) |
| BACKLOG | Spaces#1 | Optional visitor email check (code, like signing) |
| BACKLOG | Platform#1 | Read rate limits per isolate; durable read cap for share links if abused |
| BACKLOG | Platform#2 | Ask under concurrency: p95 10.5 s for 8 at once |

| Fruit | Data migration | Move Pagewell orgs/members/documents/versions/threads/spaces to Fruit: needs an export from Pagewell's D1+R2 (org-scoped), an import into core's D1+R2 preserving ids, and a user re-invite flow; e-sign evidence stays in Pagewell. Deferred (FC-K). |
| Fruit | Synced desktop connector | The local-copy help page (FC9) documents download and upload; no desktop CLI is named on the site. |
| Fruit | integrations-worker inbox-drain tests | 5 tests in `tests/integrations-worker/src/inbound-pipeline.test.ts` fail on `main` as bootstrapped (cirrus v29): the test's fake SQL executor returns no rows for the batched event + audit insert, so `appendEventWithAudit` reports a conflict and the delivery is retried. Baseline test fixture, not product code; found in FC1. |
| Fruit | `tooling/e2e/load-stage.mjs` | imports its fixture from `apps/editor-web/scripts/fixture.mjs`, which left core with the editor (fruit-pdf). Re-point it at a core fixture before the stage load test (FC10). |
| Fruit | Spaces visitor page | Pagewell checked Spaces through the editor's visitor page (`tests/editor-e2e` › spaces-live). Core checks the same flow at the API (`tooling/e2e/spaces-stage.mjs`); the visitor page's own check returns with fruit-pdf's web app (FP2/FP6). |
| Fruit | Launcher: "Recent across apps" and "New ▸ <app>" | need per-app document kinds and a create route in the manifest; add with fruit-pdf's manifest (FP2) or a contracts minor (FC3). |
| Fruit | Registration audit | `app.registered` / `app.refused` are logs only (no org to scope an audit row); a platform audit stream would hold them (FC3). |
| Fruit | Jobs on non-PDF types | the drive stores PDFs only, so the stage stub runner returns PDF bytes and `invalid_output` covers anything else. Prove a non-PDF job end to end once the drive takes other types (FC4). |
| Fruit | Job cost and credits | jobs record `pages` and runner time but nothing is charged; the manifest's `prices` meet credits in FC8. |
| Fruit | Check the published catalog against the uploaded one | `tools.catalog` names where an app publishes its catalog, but core stores what the deploy identity uploads (a Worker cannot fetch same-account workers.dev). A scheduled check from CI could compare the two and flag drift. |
| Fruit | Drop `identity_editor_tokens` | FC6 stopped reading it (`310_identity_app_tokens` replaces it); drop the table in a later migration once no deploy reads it (FC10). |
| Fruit | Sidebar app links hand off a token | the launcher's app pages and Open with hand the tab an app token (FC6); the sidebar's app links still open plainly, so the page asks the user to open it from the launcher. |
| Fruit | Retire `/v1/auth/editor-tokens` | the pre-FC6 alias (mints for `pdf` when no `appId`); remove once fruit-pdf's editor calls `/v1/auth/app-tokens` (FP follow-up to FC6). |
| Fruit | Redeploy workers when a package they bundle changes | A change to `packages/contracts` alone (fruitwork/fruit-core#17) deployed no worker, so mcp-worker on stage kept the old argument messages until its next deploy. The deploy plan should treat bundled workspace packages as inputs of each worker. |
| Fruit | `credits.*` audit events | The design lists `credits.granted|reserved|settled|released|topped_up`; FC8 keeps the ledger as the record and emits none. Add them (and webhooks) if an org asks for credits in its audit log. |
| Fruit | A job's output versions have no page count | A version a job saves (FC4) stores no `pageCount`, so a later job on it is charged for 0 input pages (credits, FC8) and the drive shows no count. The runner could report each output's pages. |
| Fruit | Job prices on app pages | The registry's public listing has no `prices`; app pages (FC9) cannot show what a job costs until it does (a contracts change). |
| Fruit | Deploy identity by repository id | The registry's OIDC check pins the repository name and accepts any workflow on `main`; pinning `repository_id` and a workflow ref would survive a rename (FC10 OWASP review, informational). |
