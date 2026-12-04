# Contributing to Fruit.work (fruit-core)

Thanks for helping. fruit-core is an [Orunbase](https://orunbase.com) desired-state
repository: every change lands through a task-carrying pull request, and
merges to `main` deploy to `stage` and `prod`.

## How a change lands

1. **A task first.** Work is tracked in Orunbase under epic
   `fruit-core-suite-platform` (workspace `fruit-core`), not in this repository. Each task has a key
   (`FC-<k>`) and a contract at `tasks/FC-<k>.TaskContract.yaml`; its `affects`
   list is the ceiling on what the diff may touch.
2. **Branch on the grammar:** `orun/FC-<k>-<slug>`.
3. **Trailer on every commit:** `git commit --trailer "Orun-Task: FC-<k>"`.
4. **One task per PR.** The PR body ends with the `<!-- orun:manifest … -->`
   block naming the task, the epic and the skill revisions followed.
5. **Green before merge.** Every check passes; nothing is skipped or
   quarantined to get there.

The design of record is `specs/epics/fruit-core-suite-platform/`. If code and spec
disagree, fix the spec in the same PR.

## Local gates

```bash
pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build
cargo fmt --check && cargo clippy --workspace -- -D warnings && cargo test --workspace   # crates/fruit-host
orun validate --intent intent.yaml
```

## Rules that matter here

- **Tenancy is the security boundary.** Every row, R2 key (`org/<orgId>/…`),
  Durable Object, container job, AI request, MCP session and app call is scoped to one org, with a
  cross-org isolation test.
- **No real documents** in fixtures, logs, screenshots or CI artefacts. Generate
  fixtures.
- **Apps plug in, never reach in.** App workers call core through service
  bindings and released `@fruit/*` contracts; they never read core's database.
  A contract change lands here first, released as `contracts-v*`.
- **Brand.** No ArtCraft, PdfCraft or Pagewell marks on user-visible surfaces; "built on
  PdfCraft" in prose is fine.
- **No secrets** in commits, logs or PR bodies.

By contributing you agree that your contribution is licensed under Apache-2.0.
