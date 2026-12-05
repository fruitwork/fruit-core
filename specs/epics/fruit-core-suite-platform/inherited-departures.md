# Inherited departures (Pagewell as-built, kept)

Pagewell's D-numbered departures at `d0dcc906` that concern code this repository now owns. Each stays as built; read the full text in Pagewell's `IMPLEMENTATION-STATUS.md` (fruit-pdf keeps a copy under `specs/epics/fruit-pdf-app/inherited/`) before moving the files it names.

| D | Summary | Area | Owner |
|---|---|---|---|
| D1 | Built in account `openproduct-6ny98czp` (`ws_52SNF622`), not the brief's account/`nexo` connection (risk PW-L) | workspace, Cloudflare connection | both |
| D2 | Built from `cirrus-baseline` `baseline-v28`, successor of retired `cirrus` (risk PW-K) | whole repo baseline | core |
| D3 | No product domain; serves on `*.vijayakrishnan12994.workers.dev` | all public origins | both |
| D9 | Drive migration `200_files_core`; version blobs at fresh `blob/<blobId>.pdf` key per write | `packages/db` migrations, `packages/shared/src/r2-keys.ts` | core |
| D10 | Drive under `/v1/organizations/{org}`; quotas from billing entitlements; multipart >95 MiB; edge routes | `apps/files-worker`, `apps/api-edge`, `packages/policy-engine`, billing allowlist, `infra/terraform/cloudflare-r2` | core |
| D11 | Drive in console at `/orgs/:orgSlug/drive`; Open hands editor a session via postMessage | `apps/web-console-next` `lib/drive.ts` (`handoffReply`), `apps/editor-web` `/edit/<doc>` | both |
| D12 | R2 buckets `pagewell-files-<env>` drop the `stg-`/`prod-` prefix (token scope) | `infra/terraform/cloudflare-r2` | core |
| D13 | One sharing decision in policy; guests = verified sign-in; link tokens plain SHA-256; allow_download cosmetic | `packages/policy-engine`, `apps/files-worker`, `tests/policy-engine` | core |
| D14 | files-worker sharing: per-route checks, guest breadcrumbs, links, UUIDv7 audit ids, invite emails, edge `/v1/l/*` | `apps/files-worker`, `apps/api-edge`, notifications-worker | core |
| D15 | Team profile on: `SOLO_MODE` off; members, invitations, Drive as org home | api-edge, identity-worker, membership-worker, console build | core |
| D16 | Console sharing: share dialog, Shared with me, Activity, Settings → Guests | `apps/web-console-next` | core |
| D18 | Jobs act through the drive as the person; `JobRunner` Durable Object instead of a Queue | `apps/pdf-jobs-worker`, migration `220_jobs_core` | both |
| D20 | Review tables (`240_review_core`); server is source of truth; anchor carry/outdated rule | `packages/db`, `packages/shared/src/anchors.ts` | core |
| D21 | review-worker + DocRoom: org-scoped room route, single-use tickets, lease, review requests, mentions | `apps/review-worker`, api-edge WS passthrough, files-worker `…/versions/{n}/text` | core |
| D22 | Editor review panel: page-level comments (no selection), lease as courtesy, room via ticketed WS | `apps/editor-web` (panel), review-worker API | both |
| D27 | Remote MCP: stateless Streamable HTTP, ten tools, `pdf_run`, confirmations as tool result | `apps/mcp-worker` (migration 260) | both |
| D28 | mcp-worker is its own OAuth 2.1 AS on D1 (not workers-oauth-provider); console consent page | `apps/mcp-worker` (migration 261), console `/mcp/authorize` | core |
| D29 | Settings → MCP: setup, connected apps, per-key confirmation switch | console, `mcp_key_settings` (migration 262), `apps/mcp-worker/docs/connect.md` | core |
| D30 | Ask index in D1, not Vectorize; exact scoring; Workers AI models via AI Gateway; no BYOK | `apps/ai-worker`, `packages/db/src/ai` (`chunksFor`) | core |
| D31 | Editor Ask panel; citations render page in panel (canvas doesn't scroll); golden eval | `apps/editor-web`, `tooling/e2e/ai-eval.mjs` | both |
| D32 | Assistant loop runs in editor, model step in ai-worker `/agent`; 12-tool catalog; provenance header | `apps/ai-worker`, `@fruit/contracts/agent`, files-worker provenance | both |
| D34 | Spaces in ai-worker: 1–20 docs, creator-access reads, hashed links, views without question text | `apps/ai-worker` | core |
| D35 | Visitor page at editor `/space/<token>` with bridge `replace()`; console Spaces page | `apps/editor-web`, `crates/pagewell-web-bridge`, console Spaces | both |
