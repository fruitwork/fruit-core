# WAITING — what only a person can unblock (fruit-core)

Each item: what is blocked, what to do, and how we know it is done. No secrets here. The paired list is fruitwork/fruit-pdf `WAITING.md`.

| # | Blocks | What to do | Done when |
|---|---|---|---|
| W2 | local Rust/wasm builds on the owner's Mac (not cloud sessions or CI) | fix Homebrew cargo; install wasm-bindgen and docker. Cloud sessions install the toolchain from fruit-pdf's `rust-toolchain.toml` (FP1) | `cargo build` works on the Mac |
| W4 | the `orun/compliance` check never reports | Orunbase console → each workspace → repository link enforcement (`advisory` or `required`); check the `orun-cloud` App's Checks permission on the `fruitwork` org install | an `orun/compliance` check run appears on a PR. Until then PRs merge when every check that exists is green and `orun pr check <KEY> --base origin/main` passes |
| W5 | ~~FC1: the `cloudflare-r2` lane~~ done 2026-12-05 | `CLOUDFLARE_R2_TOKEN` (brokered, `r2-data`, buckets `fruit-core-files-stage,prod`, workspace-shared) created by the owner | done: the stage `cloudflare-r2` plan is green on #5 |
| W6 | ~~FC1: `files-worker` on dev/stage/prod (it reads `WIRING_CLOUDFLARE_R2`, published only when the bucket component applies on `main`) | merge fruitwork/fruit-core#6 (R2 bucket component alone), let its stage and prod lanes apply | done 2026-12-05: #6 merged and applied |
| W7 | minting FC-3 and FC-4 in Orunbase (this session's proxy swaps the CLI's login for one that sees no workspace) | from a signed-in shell on a `main` checkout: `orun task create --workspace ws_M2C17MFJ --milestone mls_4H4KX8BP --adopt FC-3 --prefix FC --contract tasks/FC-3.TaskContract.yaml`, then `--milestone mls_8N44PY8T --adopt FC-4 … --contract tasks/FC-4.TaskContract.yaml` | `task_get FC-3` and `FC-4` return the tasks |
| — | FC5/FP3, FC8, FP3 (later) | widen the `fruitwork` connection for Containers, Workers AI and AI Gateway when their milestone starts; a Polar product for credits (FC8); the Workers Paid plan for Containers (FP3) | checked at the start of each milestone |
