# jobs-worker-tests — runbook

- Run: `pnpm --filter @saas/jobs-worker-tests test`.
- The tests use the sample manifest in `tooling/e2e/fixtures/sample-app.json`: change an operation there and the tests follow it.
- A failure in the runner-protocol tests usually means `@fruit/contracts/runner` and `@fruit/app-sdk/runner` disagree: both are released together, so fix them in one change and bump the contracts version.
