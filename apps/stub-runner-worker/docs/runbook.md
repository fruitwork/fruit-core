# stub-runner-worker — runbook

- **Deployed where:** stage only (`fruit-core-stub-runner-worker-stage`), on pushes to `main`. Dev and prod verify only.
- **Who calls it:** jobs-worker on stage, through `RUNNER_SAMPLE`. It has no public route.
- **If jobs for `sample` fail with `runner_unavailable`:** check that this worker exists and that jobs-worker's stage config still binds it. `node tooling/deploy/app-bindings.mjs --root . --app jobs-worker --env stage --list` shows the binding.
- **If it must be removed:** first remove `RUNNER_SAMPLE` from jobs-worker's stage config, or jobs-worker's next deploy fails its app-bindings check.
