# fruit-core ledger

Read first on every resume, then `WAITING.md` (repo root; the owner's Mac also keeps notes outside the repo), `orun task epic show fruit-core-suite-platform`, `specs/epics/fruit-core-suite-platform/IMPLEMENTATION-STATUS.md`, `MOVE-MAP.md`, and `gh pr list --state all`. The paired app's ledger is fruitwork/fruit-pdf `ai/context/fruit-pdf-ledger.md`.

## Status (2026-12-05)

FC0 done. FC1 ✅ (#6 R2 bucket, #7 import, #9 e2e/smoke fixes, #10 site subdomain; stage suites green: drive 44, sharing 47, review 30, mcp 50, conformance 6, ai-eval 30/30, spaces 24). FC2 merged (#8), awaiting the `contracts-v0.1.0` tag (W1). FC3 ✅ (#11, FC-5: app registry in config-worker, OIDC deploy identity at the edge, launcher/Open with/nav in the console, contracts 0.2.0; `apps-stage` green on main). FC4 ✅ (#12, FC-6: generic jobs-worker, runner protocol, `RUNNER_<ID>` bindings, stage stub runner, contracts 0.3.0; `apps-stage` + `jobs-stage` green on main). FC5 ✅ (#13, FC-7: tool catalogs in the registry, `tool_search`/`tool_call` over them, `actor: agent:<client>`, contracts 0.4.0; proven with the sample app's catalog, fruit-pdf's joins after its runner deploys; mcp-stage 62, conformance 6, jobs-stage 29 on stage; #14 fixed jobs-stage's op list). FC6 in progress (FC-8: `fwa_` app tokens scoped to an app, org and optional document; console hands any app's tab a token; the `.fruit.work` zone and cookie wait on W8; #15 merged, `app-tokens-stage` green). FC7 ✅ (FC-9: tool calls relayed to a live tab through the DocRoom, `tool_call` `target`, arguments validated in core, contracts 0.5.0; #16, #17, #18; session-stage 14, app-tokens 39, mcp-stage 62 on stage; fruit-pdf's editor answers since FP5). FC8 in progress (FC-10: credits ledger in D1, monthly grant per plan, jobs hold/settle/release by the manifest's prices, 402 `insufficient_credits`, balance and usage routes in metering-worker, contracts 0.6.0; Usage page (#20); AI questions and assistant steps cost credits; Polar top-ups wait on a Polar product). Cloud sessions: the proxy replaces the orun CLI's login for api.orunbase.com, so Orunbase writes (task create, secrets) go to the owner (WAITING W7).

## Inputs actually used

| Input | Value |
|---|---|
| Account | `openproduct-k3vfwcch` / `ws_K3VFWCCH` |
| Workspace | `Fruit Core` / `fruit-core` = `ws_M2C17MFJ` (`org_4188cc2cfbcf4ebe8dfe3fc95a3164d7`) |
| Paired workspace | `Fruit PDF` / `fruit-pdf` = `ws_PZ26XB18` |
| Cloudflare connection | `fruitwork` = `int_2ea7aaffee4f43588426e5b3a75ce2ad` (account-shared) |
| GitHub connection | `fruitwork` = `int_b5198f3b8bb44a59b350fa4457bf8ea3` (Orunbase App on org `fruitwork`, all repos; replaced the user-level `fruitadmin` install for repo work) |
| workers.dev subdomain | `fruitwork` |
| Repo | `fruitwork/fruit-core` (public) |
| Domain | `fruit.work` zone on the fruitwork Cloudflare account; Email Sending on `mail.fruit.work` |
| Baseline | `cirrus-baseline` `baseline-v29` (v28 requested; the registry resolves it to v29) |
| `PAGEWELL_REF` | `d0dcc906862d56b7b2b0ce269b1d725ecd00ab2e` |
| `PDFCRAFT_REF` | `v0.22.0` = `ac140f809d554981a5276d748e6193fcf4d4bdfa` (fruit-pdf) |
| Contracts | none released yet (FC2) |
| Epic | `fruit-core-suite-platform` = EP-3 (`epc_4JANWAQ1`), cluster FC |

## Milestones (Orunbase ids)

FC0 `mls_15FQMHZF` · FC1 `mls_4H4KX8BP` · FC2 `mls_8N44PY8T` · FC3 `mls_BE45WRGN` · FC4 `mls_F8MK848Z` · FC5 `mls_9KJMJ84A` · FC6 `mls_NGT6XYCX` · FC7 `mls_SEPTQW2Z` · FC8 `mls_XCAG9RRV` · FC9 `mls_QD2SS6GK` · FC10 `mls_XEGB7MA8`

## Tasks

| Key | Milestone | PR | Rung |
|---|---|---|---|
| FC-1 | FC0 | #3 (91f6f96) | done on merge |
| FC-2 | FC0 | #4 (c1473a7) | done on merge |
| FC-3 | FC1 | #6, #7, #9, #10 | done; task not minted (W7) |
| FC-4 | FC2 | #8 | merged; done when the tag's release is green (W1); task not minted (W7) |
| FC-5 | FC3 | #11 (4c5e043) | done; task not minted (W7) |
| FC-6 | FC4 | #12 | done; task not minted (W7) |
| FC-7 | FC5 | #13, #14 | done; task not minted (W7) |
| FC-8 | FC6 | #15 (app tokens) | part 1 merged; the cookie waits on W8; task not minted (W7) |
| FC-9 | FC7 | #16, #17, #18 (live-session relay) | ✅ done; task not minted (W7) |
| FC-10 | FC8 | #19 (credits: ledger, jobs, reads), #20 (Usage page), #21 (stage fix), #22 (AI in credits) | in progress; Polar top-ups wait (WAITING); task not minted (W7) |
| FC-11 | FC9 | #23 (suite site: apps from the registry, credits pricing, local-copy and credits help), this PR (records) | ✅ done: live on stage and prod; task not minted (W7) |
| FC-12 | FC10 | #25 (prod smoke after the split, load-stage fixture, signed-in smoke, prod-smoke workflow), this PR (OWASP review: 4 fixes) | in progress; signed-in prod waits on W10; task not minted (W7) |

## Skill revisions run under (orun skills list, 2026-12-04)

| Skill | rev |
|---|---|
| orunbase | `sha256:fe17c72a27677ad7935fb59f4e74076038d5bf6f95639eebcbaf175087f32404` |
| software-factory | `sha256:ac5be0858451337cddf64fe65be336be119dd17a5d11aff776c918b73af1dc35` |
| orun-cli | `sha256:8c475ab27e312b0f7bf78453bab1ee64d9c8f77d033a3c9986a654b85ec229d9` |
| planning | `sha256:6caf76f6fc7099f355761e45d23afcaf59ccc7b8458af81def0b4d95f49c0f63` |
| design-authoring | `sha256:e6ed5ba1b93ec7d9f2900fcae69b7e7b54db92094f4f1a60f746f38c1c3ed975` |
| initiative-lifecycle | `sha256:9ed675c8927140e4aee5f64cc21521cf1889af9d45b86b89dee68d92b3a13085` |
| milestone-loop | `sha256:8a814c285a9f30d0a4d2c91521ac513aed0f532ff18bdc3fb4e30ccf840c2293` |
| task-branch-pr | `sha256:83c7d906a21d7919290364e9e5fa429b84947cab4f70c7083f456c80f1f6ebfd` |
| pr-provenance | `sha256:ea0af746b15ef259878c1573ea57faf427f160a43f7cfcbf94516a434f682b43` |
| mcp-tools | `sha256:d070d616a00b1fe03e17062e1daf4c95d05509090b2b563f9a511f268938e73a` |

## Decisions

- 2026-12-04: milestone tables pre-approved by the user in the prompt.
- 2026-12-04: build on cirrus-baseline v29 (registry moved past v28) — FC-J.
- 2026-12-04: no data migration from Pagewell (FC-K); Pagewell keeps running untouched.
- 2026-12-04: Orunbase writes go through the orun CLI as `admin@fruit.work`; the session's remote MCP connector is another identity (FC-I).

## Build notes

- FC1 import recipe (re-runnable): renames (`MOVE-MAP.md` header, plus `PagewellError`/`PagewellFactory` → `FruitWork…`, `PAGEWELL_` → `FRUIT_CORE_`) applied to Pagewell at `ef64264` (base) and at the ref (theirs), then `git merge-file <ours> <base> <theirs>` per FC1 row. 922 identical, 330 new, 57 bootstrap-kept, 96 merged, 6 hand-resolved.
- Config tests in `tests/api-edge` read the rendered `apps/*/wrangler.jsonc`: run `pnpm wire:fixture` in each app first (CI does).
- `tests/integrations-worker` inbound-pipeline: 5 failures pre-existing on `main` (baseline test fake), BACKLOG.

- The bootstrap needs an orun newer than the latest release (v2.96.0): baseline v29's `orun.integrations/reconcile` hook passes a `secrets` list that exists only on sourceplane/orun `main`. Built from main (12d3a55) with `ORUN_BACKEND_URL=https://api.orunbase.com` (source builds default to the oruncloud workers.dev backend).
- The GitHub org runs ~5 Actions jobs at once: the first convergence deadlocked (prod lanes polling for prod wiring held every slot while the prod D1 job waited). Fix: cancel, re-run the D1 job alone, then `gh run rerun --failed`.

## Live URLs

- api-edge: https://fruit-core-api-edge-stage.fruitwork.workers.dev/health · https://fruit-core-api-edge-prod.fruitwork.workers.dev/health
- console: https://fruit-core-web-console-next-stage.fruitwork.workers.dev · https://fruit-core-web-console-next-prod.fruitwork.workers.dev
- repo: https://github.com/fruitwork/fruit-core

## Measured budgets

(none yet; Pagewell's are the baseline — see the epic's inherited notes)

## Open risks

See `specs/epics/fruit-core-suite-platform/risks-and-open-questions.md` (FC-A…FC-K, carried PW-D/F/G).
