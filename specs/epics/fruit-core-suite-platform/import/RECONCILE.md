# FC1 import — reconciliation record

How Pagewell (`vijayakrishnans/pagewell@d0dcc906862d56b7b2b0ce269b1d725ecd00ab2e`) was brought into fruit-core, and every place it was not a straight copy. Task FC-3.

## Method

1. **Rows.** Every `core` and `both-template` row of `MOVE-MAP.md` with milestone FC1 (1,404 rows after this PR's rule changes below).
2. **Renames** (the move map's rules, in this order): `vijayakrishnan12994.workers.dev` → `fruitwork.workers.dev`; `ws_52SNF622` → `ws_M2C17MFJ`; `openproduct-6ny98czp` → `openproduct-k3vfwcch`; `pagewell.app` → `fruit.work`; `PagewellError`/`PagewellFactory` → `FruitWorkError`/`FruitWorkFactory` (the bootstrap's own spelling); `PAGEWELL_` → `FRUIT_CORE_`; `pwe_` → `fwa_`; `pagewell` → `fruit-core`; `Pagewell` → `Fruit.work`. Then by hand: `Fruit.work` used as an identifier became `FruitWork` (the SDK client class, 8 SDK tests), and the MCP client-config key `fruit-core:` became `"fruit-work":` (console MCP settings and its test).
3. **Three-way merge, per file.** Base = Pagewell at `ef64264` (its own cirrus v28 bootstrap, the commit before its first feature PR) with the same renames; theirs = Pagewell at the pinned ref, renamed; ours = fruit-core's v29 bootstrap. `git merge-file` keeps v29's wiring (workspace ids, redeploy markers, `@@wiring(...)@@`, CI lane pins) and lays Pagewell's changes on top. Pagewell deleted no bootstrap file between `ef64264` and the ref.

| Outcome | Files |
|---|---|
| identical to the bootstrap after renames | 922 |
| new (not in the bootstrap) | 330 |
| bootstrap kept (Pagewell never changed the file; differences are v28→v29 or wiring) | 57 |
| merged cleanly | 96 |
| merged by hand (conflicts) | 6 |
| not copied | 2 (`pnpm-lock.yaml`: regenerated; `apps/web-console-next/console-artifact.pin.json`: the bootstrap's, do-not-hand-edit — sources no longer hash to it, so CI builds the console from source) |

## Conflicts, resolved by hand

| File | Resolution |
|---|---|
| `.gitignore` | union: the bootstrap's patterns plus Pagewell's (PW-2: `!.env.example`, `*.pfx`, `*.pdf` except generated fixtures); `apps/editor-web/dist/` dropped (fruit-pdf's) |
| `apps/api-edge/wrangler.template.jsonc` | the bootstrap's `CONSOLE_CUSTOM_DOMAIN` (`stage.`/`prod.fruit.work`) with Pagewell's `SOLO_MODE: "false"` (the team profile, PW-18) |
| `apps/identity-worker/wrangler.template.jsonc` | the bootstrap's `OAUTH_ALLOWED_CONSOLE_ORIGINS` with `SOLO_MODE: "false"` |
| `apps/web-console-next/next.config.mjs` | Pagewell's: `NEXT_PUBLIC_SOLO_MODE` defaults to `"false"` (team profile); must match the edge, identity and membership |
| `apps/web-console-next/wrangler.jsonc` | `CONSOLE_PRODUCT_NAME: "Fruit.work"`, `CONSOLE_WORKERS_DEV_SUBDOMAIN: "fruitwork"` |
| `apps/policy-worker/component.yaml` | the bootstrap's single `# orun: redeploy` marker; Pagewell's seven PW-* markers are history, not configuration |

## Pagewell's platform changes ported into the bootstrap (merged files)

Among the 96 merged files, the changes that matter beyond the new workers:

- **R2:** `infra/terraform/cloudflare-r2` (new) — buckets `fruit-core-files-stage` and `fruit-core-files-prod`, no namespace prefix (Pagewell's D12), published as `WIRING_CLOUDFLARE_R2`; `files-worker` binds it as `FILES_BUCKET`. Needs a brokered `CLOUDFLARE_R2_TOKEN` (`r2-data`) on the workspace (WAITING W5).
- **`first-primary` D1 reads (PW-101):** `packages/db/src/d1/primary.ts`, used where a revocation must apply at once (mcp-worker's token checks).
- **CSP nonces (PW-100, PW-111):** `apps/web-console-next/src/middleware.ts`, `security-headers.mjs`, `app/layout.tsx`, `app/providers.tsx`.
- **Workers Logs without invocation logs** (review #10) on every worker's wrangler template.
- **Team profile (PW-18):** `SOLO_MODE=false` across edge, identity, membership and console; nav without Projects/Usage.
- **Security floors (PW-86):** `pnpm-workspace.yaml` `overrides`.
- **`stack-tectonic` 0.23.0 → 0.24.1** in `intent.yaml` (Pagewell's bump, kept), and the Site link on stage and prod.
- **`turbo` ^2.5.4 → ^2.11.13** in the root `package.json`.
- **Contracts, SDK, DB:** the drive, sharing, jobs, review, MCP, AI, agent and spaces modules and their exports; migrations `200`–`306` with the manifest.
- **Brand check, extended:** `tooling/brand-check` and `.github/workflows/brand-check.yml`, which now also forbid **Pagewell** on user-visible surfaces (with a test); `pnpm brand:check` at the root.

## The PDF boundary — what was left out or stubbed

| Piece | In Pagewell | In fruit-core after FC1 | Where it goes |
|---|---|---|---|
| e-sign contracts | `packages/contracts/src/sign.ts`, export `./sign` | removed | fruit-pdf `apps/pdf-app-worker/src/sign/contracts.ts` (FP4) |
| e-sign repository | `packages/db/src/sign/`, export `./sign`, `tests/db/src/sign.test.ts` | removed | fruit-pdf `packages/pdf-db` (FP4) |
| e-sign migrations | `250_sign_core`, `251_sign_sender`, `301_sign_otp_limits` | not copied; manifest documents the reserved gap | fruit-pdf `packages/pdf-db` (FP4) |
| SDK `SignClient` | `packages/sdk/src/sign.ts` (+ test) | removed from the client | fruit-pdf app pages (FP6) |
| edge envelope + signer routes | `apps/api-edge/src/sign-facade.ts`, `SIGN_WORKER` binding, `sign` rate class | removed | dropped; reached as `/v1/apps/pdf/*` (FC3) |
| `pdf-jobs-worker` binding | `JOBS_WORKER` on edge, ai-worker, mcp-worker | binding removed (code paths already answer 503 / skip without it) | core's generic `jobs-worker` (FC4) |
| MCP `sign_request`, `pdf_run` | tools | removed; instructions and comments rewritten | app tools through the registry (FC5), fruit-pdf's catalog (FP3) |
| MCP `tool_search` / `tool_call` | PdfCraft's 216-tool catalog in `@saas/contracts/engine-tools` | kept, over an **empty** catalog stub (type kept) | the registry's catalogs (FC5) |
| engine-tools test | `tests/mcp-worker/src/engine-tools.test.ts` | removed | fruit-pdf runner tests (FP3) |
| console "Run a tool…", "Request signatures…", Envelopes nav, `jobs.ts`/`sign.ts` tests | drive menu, dialogs, nav | removed | fruit-pdf app pages (FP6) |
| site e-signatures help page | `apps/site/pages/docs/e-signatures.html` | removed with its links and `SIGN_*` build values | the PDF app's help (FP6, linked from the suite site in FC9) |
| editor origin | `pagewell-editor-web-<env>` | `fruit-pdf-web-<env>` (edge CORS, console Open in editor, review-worker `EDITOR_URL`, site peers) | `pdf.fruit.work` in FC6 |

Kept on purpose (behaviour unchanged, cleaned up by the milestone named): editor-token scope rules that name `/envelopes` (FC6 app tokens), job contracts and migrations `220`/`280`/`306` (FC4 generalises them), `x-fruit-core-page-count` and the `fruit-core:*` postMessage types the editor uses (fruit-pdf adopts these names in FP2), the console's `pdf_run` approval wording (FC5), the site's PDF-first copy (FC9).

## Tests changed

- `tests/mcp-worker`: harness without sign- and pdf-jobs-worker; `sign_request`/`pdf_run`/engine-catalog tests removed; one new test pins FC1's stub (empty catalog, `tool_call` refuses, `job_status` unavailable); settings expect 11 tools; the OAuth test confirms `doc_share` where it confirmed `sign_request`.
- `tests/web-console-next`: nav without Envelopes; editor origin `fruit-pdf-web-<env>`.
- `tests/api-edge`: editor origin `fruit-pdf-web-<env>`.
- `packages/db/src/manifest.ts`: checksums of `200`–`306` recomputed after the comment renames (never applied in fruit-core: FC-K, no data migration).

Pre-existing on `main` and not touched here: `tests/integrations-worker` `inbound-pipeline.test.ts` (5 failures: its fake SQL executor returns no rows for the batched event-plus-audit insert, so `appendEventWithAudit` reports a conflict) — BACKLOG.

## Move-map rule changes (tools/move-map/generate.ts)

Sign pieces inside shared packages now route to fruit-pdf (`packages/db/src/sign/`, `tests/db/src/sign.test.ts`, `packages/contracts/src/sign.ts`, `packages/sdk/src/sign.ts` and its test, `tests/web-console-next/src/{sign,jobs}.test.ts`, `tests/mcp-worker/src/engine-tools.test.ts`, `apps/site/pages/docs/e-signatures.html`); the edge's sign facade and its test are `drop`. Counts: core 1,368 · pdf 2,141 · both-template 73 · drop 123 · unmatched 0.

## Files merged (theirs on ours)

- `.gitignore` (conflict, above)
- `apps/admin-worker/wrangler.template.jsonc`
- `apps/api-edge/component.yaml`
- `apps/api-edge/src/app-config.ts`
- `apps/api-edge/src/auth-facade.ts`
- `apps/api-edge/src/cors.ts`
- `apps/api-edge/src/env.ts`
- `apps/api-edge/src/idempotency.ts`
- `apps/api-edge/src/index.ts`
- `apps/api-edge/src/org-facade.ts`
- `apps/api-edge/src/rate-limit.ts`
- `apps/api-edge/src/resolve-actor.ts`
- `apps/api-edge/wrangler.template.jsonc` (conflict, above)
- `apps/billing-worker/src/router.ts`
- `apps/billing-worker/wrangler.template.jsonc`
- `apps/config-worker/wrangler.template.jsonc`
- `apps/events-worker/wrangler.template.jsonc`
- `apps/identity-worker/src/handlers/resolve-bearer.ts`
- `apps/identity-worker/src/index.ts`
- `apps/identity-worker/src/router.ts`
- `apps/identity-worker/src/services/auth.ts`
- `apps/identity-worker/wrangler.template.jsonc` (conflict, above)
- `apps/integrations-worker/wrangler.template.jsonc`
- `apps/membership-worker/src/index.ts`
- `apps/membership-worker/wrangler.template.jsonc`
- `apps/metering-worker/wrangler.template.jsonc`
- `apps/notifications-worker/src/templates/index.ts`
- `apps/notifications-worker/wrangler.template.jsonc`
- `apps/policy-worker/component.yaml` (conflict, above)
- `apps/policy-worker/wrangler.jsonc`
- `apps/projects-worker/wrangler.template.jsonc`
- `apps/web-console-next/component.yaml`
- `apps/web-console-next/next-env.d.ts`
- `apps/web-console-next/next.config.mjs` (conflict, above)
- `apps/web-console-next/package.json`
- `apps/web-console-next/src/app/(app)/layout.tsx`
- `apps/web-console-next/src/app/(app)/orgs/[orgSlug]/projects/[projectSlug]/environments/page.tsx`
- `apps/web-console-next/src/app/(app)/orgs/[orgSlug]/projects/page.tsx`
- `apps/web-console-next/src/app/(app)/orgs/[orgSlug]/settings/api-keys/page.tsx`
- `apps/web-console-next/src/app/(app)/orgs/[orgSlug]/settings/invitations/page.tsx`
- `apps/web-console-next/src/app/(app)/orgs/[orgSlug]/settings/members/page.tsx`
- `apps/web-console-next/src/app/demo/page.tsx`
- `apps/web-console-next/src/app/layout.tsx`
- `apps/web-console-next/src/app/login/page.tsx`
- `apps/web-console-next/src/app/providers.tsx`
- `apps/web-console-next/src/components/config/config-surface.tsx`
- `apps/web-console-next/src/components/shell/bottom-tabs.tsx`
- `apps/web-console-next/src/components/shell/nav-items.ts`
- `apps/web-console-next/src/components/shell/settings-nav.ts`
- `apps/web-console-next/src/components/shell/sidebar.tsx`
- `apps/web-console-next/src/components/ui/zod-form.tsx`
- `apps/web-console-next/src/components/webhooks/create-endpoint-dialog.tsx`
- `apps/web-console-next/src/components/webhooks/edit-endpoint-dialog.tsx`
- `apps/web-console-next/src/lib/app-config.ts`
- `apps/web-console-next/src/lib/last-org.ts`
- `apps/web-console-next/src/lib/query-keys.ts`
- `apps/web-console-next/src/lib/session.tsx`
- `apps/web-console-next/src/lib/solo-mode.ts`
- `apps/web-console-next/wrangler.jsonc` (conflict, above)
- `apps/webhooks-worker/wrangler.template.jsonc`
- `intent.yaml`
- `package.json`
- `packages/cli/package.json`
- `packages/contracts/package.json`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/membership.ts`
- `packages/contracts/src/notifications.ts`
- `packages/db/package.json`
- `packages/db/src/d1/index.ts`
- `packages/db/src/identity/index.ts`
- `packages/db/src/identity/repository.ts`
- `packages/db/src/identity/types.ts`
- `packages/db/src/manifest.ts`
- `packages/db/src/runner/d1-api-adapter.ts`
- `packages/db/src/types.ts`
- `packages/policy-engine/src/index.ts`
- `packages/sdk/package.json`
- `packages/sdk/src/errors.ts`
- `packages/sdk/src/index.ts`
- `packages/sdk/src/transport.ts`
- `packages/shared/package.json`
- `packages/shared/src/index.ts`
- `packages/webhook-verifier/package.json`
- `pnpm-workspace.yaml`
- `tests/api-edge/src/edge-timing.test.ts`
- `tests/api-edge/src/idempotency-cache.test.ts`
- `tests/api-edge/src/idempotency-replay.test.ts`
- `tests/api-edge/src/org-facade.test.ts`
- `tests/config-worker/src/deployment-config.test.ts`
- `tests/contracts/package.json`
- `tests/contracts/tsconfig.json`
- `tests/db/package.json`
- `tests/db/src/integrations-migration.test.ts`
- `tests/db/tsconfig.json`
- `tests/identity-worker/src/helpers/fake-repository.ts`
- `tests/policy-engine/src/policy-engine.test.ts`
- `tests/web-console-next/package.json`
- `tests/web-console-next/src/app-config.test.ts`
- `tests/web-console-next/src/breadcrumbs.test.ts`
- `tests/web-console-next/src/create-org-model.test.ts`
- `tests/web-console-next/src/last-org.test.ts`
- `tests/web-console-next/src/nav-items.test.ts`

## Bootstrap kept (Pagewell had not changed the file)

- `apps/admin-worker/component.yaml`
- `apps/billing-worker/component.yaml`
- `apps/config-worker/component.yaml`
- `apps/events-worker/component.yaml`
- `apps/identity-worker/component.yaml`
- `apps/integrations-worker/README.md`
- `apps/integrations-worker/component.yaml`
- `apps/membership-worker/component.yaml`
- `apps/metering-worker/component.yaml`
- `apps/notifications-worker/component.yaml`
- `apps/projects-worker/component.yaml`
- `apps/web-console-next/src/lib/api.ts`
- `apps/webhooks-worker/component.yaml`
- `apps/webhooks-worker/src/app-config.ts`
- `infra/db-migrate/component.yaml`
- `infra/terraform/cloudflare-d1/component.yaml`
- `infra/terraform/cloudflare-domain/README.md`
- `infra/terraform/cloudflare-domain/component.yaml`
- `infra/terraform/cloudflare-domain/terraform/main.tf`
- `infra/terraform/cloudflare-kv/component.yaml`
- `packages/cli/component.yaml`
- `packages/cli/src/__tests__/auth.test.ts`
- `packages/cli/src/__tests__/commands.test.ts`
- `packages/cli/src/__tests__/helpers.ts`
- `packages/cli/src/__tests__/notification-preferences.test.ts`
- `packages/cli/src/__tests__/security-events.test.ts`
- `packages/cli/src/__tests__/webhook-deliveries-replay.test.ts`
- `packages/cli/src/__tests__/webhook-deliveries.test.ts`
- `packages/cli/src/__tests__/webhook-disable.test.ts`
- `packages/cli/src/__tests__/webhook-enable.test.ts`
- `packages/cli/src/__tests__/webhook-secrets-rotate.test.ts`
- `packages/cli/src/__tests__/writes-and-cross-reads.test.ts`
- `packages/cli/src/auth/login.ts`
- `packages/cli/src/auth/whoami.ts`
- `packages/cli/src/brand.ts`
- `packages/cli/src/cli-runner.ts`
- `packages/cli/src/commands/webhook-sign.ts`
- `packages/cli/src/commands/webhook-verify.ts`
- `packages/cli/src/router.ts`
- `packages/contracts/component.yaml`
- `packages/db/component.yaml`
- `packages/notifications-client/component.yaml`
- `packages/policy-engine/component.yaml`
- `packages/sdk/README.md`
- `packages/sdk/component.yaml`
- `packages/sdk/src/__tests__/auth.test.ts`
- `packages/sdk/src/__tests__/environments.test.ts`
- `packages/sdk/src/__tests__/events.test.ts`
- `packages/sdk/src/__tests__/resources.test.ts`
- `packages/sdk/src/__tests__/sdk.test.ts`
- `packages/sdk/src/notifications.ts`
- `packages/shared/component.yaml`
- `packages/testing/component.yaml`
- `packages/webhook-verifier/component.yaml`
- `packages/webhook-verifier/src/index.ts`
- `tests/api-edge/src/cors.test.ts`
- `tests/webhooks-worker/src/delivery.test.ts`
