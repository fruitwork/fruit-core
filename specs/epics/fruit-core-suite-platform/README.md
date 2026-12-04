# Epic: fruit-core-suite-platform (FC)

**One login, one drive, one MCP endpoint and one credits balance for every Fruit app. Today the platform that holds a person's identity, organisation, documents, comments, AI and agent access is welded into a single PDF product (Pagewell). This epic lifts that platform out, unchanged in behaviour, into `fruit-core`, and gives it the three seams that make it a suite: an app registry fed by each app's `fruit-app.yaml` manifest, versioned contracts (`@fruit/contracts`, `@fruit/sdk`, `@fruit/app-sdk`, the `fruit-host` crate) that apps pin by URL and integrity, and service bindings on one Cloudflare account. Apps keep no users, orgs, files or comments; they plug in.**

It is for the organisations that use Fruit apps and for the people who build the next one. When it ships, a member signs in once on `app.fruit.work`, sees every installed app in a launcher, opens any document from one drive with the app that handles its type, reviews and comments on it live, asks questions across documents with citations, and connects Claude (or any MCP client) to one endpoint that finds and runs the tools of every app, in the cloud on credits or in their open editor tab for free.

## Status

| Field | Value |
|-------|-------|
| Status | In progress (FC0 ✅) |
| Cluster | **FC** (FC0–FC10) · Orunbase epic `fruit-core-suite-platform` = EP-3 (`epc_4JANWAQ1`) in workspace `fruit-core` (`ws_M2C17MFJ`) |
| Owner(s) | `apps/*-worker` (Cirrus platform, files, review, ai, mcp, jobs) · `packages/contracts` + `packages/sdk` + `packages/app-sdk` + `crates/fruit-host` (the wire) · `apps/web-console-next` (console + launcher) · `apps/site` (fruit.work) |
| Builds on | `cirrus-baseline` `baseline-v29` (the registry resolves the requested v28 to v29), derived from `vijayakrishnans/pagewell@d0dcc906862d56b7b2b0ce269b1d725ecd00ab2e` (Apache-2.0) |
| Changes | Imports Pagewell's platform, drive, review, AI, MCP and console; adds the app registry, generic jobs, the multi-app MCP gateway, one session across `*.fruit.work`, the live-session relay and credits. Pagewell itself is untouched. |
| Decisions locked | (1) Core owns identity, orgs, drive, review, AI, MCP, jobs, credits and the registry — once. (2) Apps plug in by manifest + service bindings + released contracts; never by reading core's database. (3) No data migration from Pagewell; Fruit is a fresh deployment on the `fruitwork` Cloudflare account. (4) Where this design and Pagewell's as-built record differ, the as-built behaviour wins. |
| Gate | FC1 is invisible (Pagewell's platform, renamed, on stage). FC3 is the first user-visible suite change (launcher). |
| Shipped as | |

## Read order

1. `design.md` — the resource model, contracts, surfaces, events, out of scope
2. `implementation-plan.md` — FC0–FC10 and what "done" means for each
3. `risks-and-open-questions.md` — FC-A… and the decisions taken
4. `IMPLEMENTATION-STATUS.md` — what actually shipped
5. `MOVE-MAP.md` / `move-map.json` — every Pagewell file, where it goes, its status

The paired app epic is `fruit-pdf-app` (FP) in `fruitwork/fruit-pdf`. Cross-repo order: FC0 → FP0 → FC1 → FC2 → FP1 → FC3 → FC4 → FP2 → FP3 → FC5 → FC6 → FP4 → FC7 + FP5 → FP6 → FC8 → FP7 → FC9 → FC10 → FP8.

## Milestones at a glance

| Milestone | What it lands | Done when |
|---|---|---|
| FC0 — the spec | this doc set, the move map, a listing-ready public repo (FC-1, FC-2) | `task_get FC-1`, `FC-2` read `done`; the move map covers 100% of Pagewell's tracked files |
| FC1 — import | platform workers, files, review, ai, mcp, console, site, packages, tooling from Pagewell, renamed, reconciled, PDF code out or stubbed | builds/tests green; stage deployed; core's share of Pagewell's suites green on stage; isolation tests pass |
| FC2 — contracts release | `@fruit/contracts`, `@fruit/sdk`, `@fruit/app-sdk` (`/ui`, `/host`), `fruit-host` crate; `contracts-v0.1.0` | tarballs + crate tag published with sums; a throwaway consumer installs them by URL in CI |
| FC3 — registry + launcher | app registry, manifest validation, launcher, "Open with", console nav from manifests | a sample manifest registers on stage and shows in launcher, drive and nav; an invalid one is refused |
| FC4 — generic jobs | `jobs-worker`: job DOs, retries, warm runner, upload keys, dispatch to the manifest's runner | jobs suite green against a stub runner; per-env binding checked at deploy |
| FC5 — MCP gateway | catalogs from the registry, `tool_search` across apps, `tool_call` (cloud), confirmations, audit | MCP conformance passes; `tool_search` returns drive and app tools with app + executors |
| FC6 — domain + one session | hostnames, `.fruit.work` cookie, `fwa_` app tokens replacing `pwe_` | sign in once on `app.`, open `pdf.` without a second sign-in; token scope tests |
| FC7 — live-session relay | `DocRoom` live-session registry and relay (paired with FP5) | a scripted MCP client runs a tool in a headless editor tab; `auto` falls back to cloud |
| FC8 — credits | ledger, prices from manifests, grants, reservations, Polar top-ups, usage pages | reservation/settlement tests; over-balance job refused clearly; usage per app and member |
| FC9 — site + docs | `fruit.work` landing, per-app pages, MCP docs, local-copy help, pricing | pages live; sitemap + Open Graph updated |
| FC10 — prod + close | prod deploy, signed-in prod smoke, stage load test, OWASP carried over | prod smoke passes; README `✅ Shipped` |
