# WAITING — what only a person can unblock (fruit-core)

Each item: what is blocked, what to do, and how we know it is done. No secrets here. The paired list is fruitwork/fruit-pdf `WAITING.md`.

| # | Blocks | What to do | Done when |
|---|---|---|---|
| W2 | local Rust/wasm builds on the owner's Mac (not cloud sessions or CI) | fix Homebrew cargo; install wasm-bindgen and docker. Cloud sessions install the toolchain from fruit-pdf's `rust-toolchain.toml` (FP1) | `cargo build` works on the Mac |
| W4 | the `orun/compliance` check never reports | Orunbase console → each workspace → repository link enforcement (`advisory` or `required`); check the `orun-cloud` App's Checks permission on the `fruitwork` org install | an `orun/compliance` check run appears on a PR. Until then PRs merge when every check that exists is green and `orun pr check <KEY> --base origin/main` passes |
| W5 | FC1: the `cloudflare-r2` lane and `files-worker` on stage and prod (the drive, and everything that reads documents) | in the Orunbase console, on workspace `fruit-core` (`ws_M2C17MFJ`), add a brokered secret `CLOUDFLARE_R2_TOKEN` from the `fruitwork` Cloudflare connection's `r2-data` template, scoped to the buckets `fruit-core-files-stage` and `fruit-core-files-prod` (as Pagewell's W3/D12). If the connection lacks R2 powers, widen it first | `secrets_list` on `ws_M2C17MFJ` shows `CLOUDFLARE_R2_TOKEN` (brokered, active) and the stage `cloudflare-r2` lane goes green |
| — | FC5/FP3, FC8, FP3 (later) | widen the `fruitwork` connection for Containers, Workers AI and AI Gateway when their milestone starts; a Polar product for credits (FC8); the Workers Paid plan for Containers (FP3) | checked at the start of each milestone |
