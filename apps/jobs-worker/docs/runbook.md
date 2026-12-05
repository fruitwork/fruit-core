# jobs-worker — runbook

## Common failures
- **`503 runner_unavailable` on POST /jobs for one app**: jobs-worker has no `RUNNER_<ID>` binding for it in this environment. `node tooling/deploy/app-bindings.mjs --root . --app jobs-worker --env <env> --list` shows the bindings; the registry shows the app as unavailable with the same reason.
- **A deploy fails in pre-deploy with "binds RUNNER_X to …, which does not exist"**: the app's runner worker is not deployed in that environment. Deploy the app first, or take the binding out of `wrangler.template.jsonc`. `fleet-stubs.mjs` deliberately never places a placeholder for an app worker.
- **Jobs retry, then fail `runner_unavailable`**: the app's runner did not answer. Look at that app's runner worker (its own repository's runbook).
- **A job fails with the runner's own code** (`limit_exceeded`, `stub_refused`, …): the runner refused it (4xx). The message is the runner's.
- **A job fails with `invalid_output`**: the drive refused what the runner returned (for example, not a type the drive stores).
- **A job fails with `not_found`**: the person it acts for can no longer read the document (trashed, unshared, guest removed). Nothing was written.
- **A job fails with `version_conflict`**: someone saved the document while the job ran. Nothing was saved; run it again.
- **Jobs stuck `running`**: the hourly sweep fails jobs running over 20 minutes (`runner_lost`).

## Adding an app's runner
1. The app declares `bindings.runner` and `jobs.operations` in its manifest and registers it (FC3).
2. Add `{ "binding": "RUNNER_<ID>", "service": "<its worker>-<env>" }` to the environment's `services` here, once that worker exists there.
3. The registry reads jobs-worker's bindings through the edge; the app turns available within a minute.

## Data
Rows: `jobs_jobs` in the shared D1 database. Result files: `org/<orgId>/jobs/<jobId>/out/…` in R2, removed after a day by the sweep. Never copy a customer's document out of R2 for debugging.
