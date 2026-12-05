# fruit-core-suite-platform (FC) — Implementation status

As-built ≠ intent. This file records what actually shipped, and every place the code departed from `design.md`.

| Milestone | State | PR |
|---|---|---|
| FC0 — the spec | ✅ done (FC-1 spec, FC-2 listing-ready) | #3, this PR |
| FC1 — import | merged (FC-3); stage verification in progress | #6 (R2 bucket), #7 |
| FC2 — contracts release | in review (FC-4) | FC-4 PR |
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
- **Empty tool catalog until FC5.** `@fruit/contracts/engine-tools` keeps its type but ships `[]`; `tool_search` finds nothing and `tool_call` refuses every name. `sign_request` and `pdf_run` are gone from MCP (11 tools).
- **The editor origin is fruit-pdf's** (`fruit-pdf-web-<env>`, fruit-pdf design §2) in the edge's CORS, the console, review-worker and the site.
- **Brand check forbids Pagewell** as well as ArtCraft and PdfCraft (`pnpm brand:check`).
- **Migration checksums `200`–`306` recomputed** after the comment renames; none was ever applied to fruit-core's D1 (FC-K).

## Inherited departures (Pagewell as-built, kept)

Pagewell's D-numbered departures that concern core-owned code are kept as built; the list is in `inherited-departures.md` (generated in FC0 from Pagewell's `IMPLEMENTATION-STATUS.md`).

### FC2 — contracts release (FC-4)

- **Renamed in place.** `@saas/contracts` and `@saas/sdk` became `@fruit/contracts` and `@fruit/sdk` in every importer (349 files); the other `@saas/*` workspace packages keep their names, as nothing outside core consumes them.
- **Source in the workspace, `dist` in the tarball.** Inside the monorepo the packages still export `src/*.ts`; `publishConfig.exports` points the packed tarballs at the built `dist/*.js` and `.d.ts`, so apps get compiled ESM with types.
- **`@fruit/contracts` is a peer of `@fruit/sdk` and `@fruit/app-sdk`.** An app installs all three tarballs from one release; a regular dependency would send npm to a registry that does not have them.
- **`@fruit/app-sdk/ui` ships the console's design tokens, not its React components.** The console's components are tied to its Tailwind and Radix setup; tokens plus `themeCss()` let app pages match without that weight. Components can join in a minor release when an app needs them.
- **`fruit-host` has no dependencies.** Tool inputs and outputs cross it as JSON text, so each bridge picks its own JSON library. Its names mirror `@fruit/app-sdk/host` one to one (`HOST_PROTOCOL = 1`).
- **Consumer check runs on PRs too.** `release-contracts.yml` packs and installs the tarballs locally on any PR that touches them, and from the release URLs on a tag. Integrity is checked against both `SHA256SUMS` and npm's lockfile.
