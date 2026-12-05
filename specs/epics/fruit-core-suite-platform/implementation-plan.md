# fruit-core-suite-platform — implementation plan

Milestones land in order (the cross-repo order interleaves FP milestones; see the sequencing note). Each milestone is one task and one PR unless a part must land separately. A milestone is marked ✅ here when its "done when" list is true, and recorded in `IMPLEMENTATION-STATUS.md`. Milestone table pre-approved by the user in the prompt, 2026-12-04.

## FC0 — the spec ✅

FC-1: this doc set and `MOVE-MAP.md` / `move-map.json` with `tools/move-map/generate.ts`. FC-2: the repo listing-ready — public, Apache-2.0 `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` ("Portions derived from vijayakrishnans/pagewell@d0dcc906862d56b7b2b0ce269b1d725ecd00ab2e (Apache-2.0), modified"), `SECURITY.md`, `CONTRIBUTING.md`, README with lineage and "not affiliated with ArtCraft or Adobe", topics (`openproduct`, `fruit-work`, `mcp`), secret scanning, push protection, branch protection on `main`.

**Done when**
- `task_get FC-1` and `FC-2` read `done`
- `MOVE-MAP.md` lists 100% of Pagewell's 3,705 tracked files (0 unmatched)

## FC1 — import ✅

FC-3…: on `orun/FC-3-import`, copy every `core` and `both-template` row of the move map, apply the rename rules, keep the bootstrap's own wiring (`intent.yaml` identity, CI lane pins, `.orun/`, `@@wiring(...)@@`) and port Pagewell's additions into it by hand, listing each in `import/RECONCILE.md`. PDF-specific code stays out; what core will later get from the registry is stubbed (the agent step catalog, job ops, envelope pages). Import commit names `vijayakrishnans/pagewell@d0dcc906…`. R2 buckets `fruit-core-files-{stage,prod}` added. The import may land as more than one PR only where a part must be live before the next (e.g. the R2 bucket component before the files-worker that binds it).

**Done when**
- `pnpm typecheck && pnpm lint && pnpm test && pnpm build` green in CI; stage deployed by the merge
- on stage: `drive-stage`, `sharing-stage`, `review-stage`, `mcp-stage` (minus `pdf_run`), `mcp-conformance`, `ai-eval` (uploaded fixtures), spaces checks green at Pagewell's counts or better
- cross-org isolation tests pass for every imported route
- `pnpm brand:check` clean (no Pagewell/ArtCraft/PdfCraft marks on surfaces)

## FC2 — contracts release pipeline

`packages/contracts` → `@fruit/contracts`, `packages/sdk` → `@fruit/sdk`, new `packages/app-sdk` (`/ui`, `/host`), new `crates/fruit-host`. A `release-contracts` workflow on `contracts-v*` tags publishes the three tarballs, `SHA256SUMS` and the crate tag. First release `contracts-v0.1.0`.

**Done when**
- the `contracts-v0.1.0` release carries three tarballs and sums; the tag builds the crate
- a throwaway consumer job installs all three by URL + integrity and type-checks against them

## FC3 — app registry, manifest validation, launcher

Migration for `apps`, `app_file_types`, `org_apps`; registry routes; deploy-identity-only manifest registration; launcher, "Open with", console nav from manifests; refused/unavailable handling.

**Done when**
- a sample manifest registers on stage and appears in the launcher, the drive's Open with, and the nav
- an invalid manifest is refused (4xx with the validation errors) and never shown

## FC4 — generic jobs-worker

From `pdf-jobs-worker`: job DOs with alarms, retries, status, per-org warm runner (PW-99), upload keys (PW-104), dispatch to the runner binding named in the manifest; the PDF op catalog and `PdfRunner` host leave for fruit-pdf.

**Done when**
- the jobs suite runs green against a stub runner on stage
- a deploy that names a missing runner binding fails its check; the registry marks the app unavailable

## FC5 — multi-app MCP gateway

Catalogs from the registry; compact mode (~10 core tools + `tool_search` + `tool_call`); cloud executor through jobs; confirmations; audit `actor: agent:<client>`.

**Done when**
- `mcp-conformance` passes; `mcp-stage` green
- `tool_search` returns drive and app tools, each naming its app and executors

## FC6 — domain and one session

Hostnames (if the zone is on the account), `.fruit.work` session cookie (stage separate names), `fwa_` app tokens replacing `pwe_` with the same limits.

**Done when**
- sign in once on `app.`, open `pdf.` with no second sign-in (stage)
- token scope tests (other org, other app, other doc, expired, after logout) pass; Pagewell's editor-token tests ported and green

## FC7 — live-session relay (paired with FP5)

`DocRoom` live-session registry and relay; `target: session|auto`; same-user only; schema validation before relay.

**Done when**
- a scripted MCP client runs a tool in a headless editor tab on stage and the change appears there with undo
- with no tab open, `auto` runs in the cloud

## FC8 — credits

Ledger, prices from manifests, monthly grants, reservations, Polar top-ups, usage pages; Pagewell's AI daily quotas mapped to credits.

**Done when**
- reservation and settlement tests pass, including refund on failure
- a job beyond the balance is refused with a clear error; browser/session execution never is
- Settings → Usage shows per app and per member

## FC9 — suite site and docs

`fruit.work` landing, per-app pages from manifests, MCP docs ("Add to Claude"), local-copy help page, pricing.

**Done when**
- pages live on stage and prod; sitemap and Open Graph updated

## FC10 — prod and close

Prod deploy, signed-in prod smoke (closes Pagewell's open BACKLOG item), stage load test, OWASP checks carried over.

**Done when**
- prod smoke passes signed in
- README status `✅ Shipped`, epic marked completed

## Sequencing note

FC1 must precede everything (nothing exists to extend). FC2 precedes FP1 because the app pins released contracts only. FC3 precedes FP2 (the app registers its manifest) and FC4 precedes FP3 (the runner sits behind core's jobs-worker). FC5 needs FP3's catalog to show app tools. FC6 precedes FP4 so the signing and editor pages share the session. FC7 and FP5 land as paired PRs. FC8 waits for real job and AI traffic through core so prices are measurable. FC9/FC10 close. Blocked tasks are skipped in favour of the next one in order that does not depend on them (WAITING.md).
