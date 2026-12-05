# stub-runner-worker

The sample app's runner, on stage only (FC4). Core's generic jobs-worker reaches it over the `RUNNER_SAMPLE` service binding and speaks the runner protocol (`@fruit/contracts/runner`) to it, through `@fruit/app-sdk/runner`, the same helper an app's runner uses. It lets `tooling/e2e/jobs-stage.mjs` prove the jobs path end to end without fruit-pdf's container.

| Operation | Inputs | Outputs | Does |
|---|---|---|---|
| `echo` | 1 | version, document | returns the input |
| `copies` | 1–5 | document | each input as its own document |
| `stats` | 1–50 | files | `stats.json` (sizes, SHA-256, the warm instance, the limits) and `text.json` |
| `fail` | 1 | files | refuses with `stub_refused` |
| `tool` | 1 | files, version, document | the sample's tool catalog (FC5, `tooling/e2e/fixtures/sample-tools.json`): `sample_byte_count` → `result.json` (bytes, lines, SHA-256); `sample_stamp {text}` → the input with a stamp line appended |

The operations are declared in the sample manifest (`tooling/e2e/fixtures/sample-app.json`).
