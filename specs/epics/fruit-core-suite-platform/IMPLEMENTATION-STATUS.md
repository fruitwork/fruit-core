# fruit-core-suite-platform (FC) — Implementation status

As-built ≠ intent. This file records what actually shipped, and every place the code departed from `design.md`.

| Milestone | State | PR |
|---|---|---|
| FC0 — the spec | ✅ done (FC-1 spec, FC-2 listing-ready) | #3, this PR |
| FC1 — import | in review (FC-3): imported, green locally; stage waits on W5 (R2 token) | FC-3 PR |
| FC2 — contracts release | | |
| FC3 — registry + launcher | | |
| FC4 — generic jobs | | |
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
- **No jobs binding until FC4.** `JOBS_WORKER` is unbound on the edge, ai-worker and mcp-worker; their code already answers 503 (or skips text extraction on upload) without it. Upload-time text extraction, `job_status` and `tool_call` are unavailable on stage until FC4.
- **Empty tool catalog until FC5.** `@saas/contracts/engine-tools` keeps its type but ships `[]`; `tool_search` finds nothing and `tool_call` refuses every name. `sign_request` and `pdf_run` are gone from MCP (11 tools).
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
