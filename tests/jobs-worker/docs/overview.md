# jobs-worker-tests

jobs-worker's tests (FC4). Jobs run through jobs-worker's router and `runJob` against the real files-worker (one SQLite engine with every migration, an in-memory R2, the real policy engine). The app is the sample app, registered in the same database with its manifest's `jobs.operations`; its runner is the real stub runner (`apps/stub-runner-worker`) behind a `RUNNER_SAMPLE` binding, so every job crosses the runner protocol (`@fruit/contracts/runner`, `@fruit/app-sdk/runner`) as it does on stage.

Covered: the registry decides what may run (unknown app or operation, input counts, outputs, an org that turned the app off); the drive decides who may run it (viewers, guests, other orgs); results land as versions, documents (once per upload key) or files kept a day; retries, refusals, limits, version conflicts, the sweep; per-org warm instances; the Durable Object's start and watchdog.
