// node --test tooling/deploy/app-bindings.test.mjs (run by @saas/jobs-worker-tests)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { appBindings, missingWorkers } from "./app-bindings.mjs";
import { bindingTargets, isAppBinding } from "./fleet-stubs.mjs";

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "app-bindings-"));
  const write = (app, config) => {
    fs.mkdirSync(path.join(root, "apps", app), { recursive: true });
    fs.writeFileSync(path.join(root, "apps", app, "wrangler.template.jsonc"), `// comment\n${JSON.stringify(config)}`);
  };
  write("jobs-worker", {
    name: "x-jobs-worker",
    env: {
      stage: { services: [{ binding: "FILES_WORKER", service: "x-files-worker-stage" }, { binding: "RUNNER_SAMPLE", service: "x-stub-stage" }] },
      prod: { services: [{ binding: "FILES_WORKER", service: "x-files-worker-prod" }] },
    },
  });
  write("api-edge", { env: { stage: { services: [{ binding: "APP_PDF", service: "pdf-app-stage" }, { binding: "JOBS_WORKER", service: "x-jobs-worker-stage" }] } } });
  return root;
}

test("app workers are APP_* and RUNNER_* bindings", () => {
  assert.equal(isAppBinding("APP_PDF"), true);
  assert.equal(isAppBinding("RUNNER_MULTI_WORD"), true);
  assert.equal(isAppBinding("FILES_WORKER"), false);
  assert.equal(isAppBinding("APP_"), false);
  assert.equal(isAppBinding(undefined), false);
});

test("fleet-stubs never places a placeholder for an app worker; app-bindings lists exactly those", () => {
  const root = repo();
  assert.deepEqual(bindingTargets(root, "stage"), ["x-files-worker-stage", "x-jobs-worker-stage"]);
  assert.deepEqual(bindingTargets(root, "stage", "only"), ["pdf-app-stage", "x-stub-stage"]);
  assert.deepEqual(appBindings(root, "jobs-worker", "stage"), [{ binding: "RUNNER_SAMPLE", service: "x-stub-stage" }]);
  assert.deepEqual(appBindings(root, "jobs-worker", "prod"), []);
  assert.throws(() => appBindings(root, "nope", "stage"));
});

test("a missing app worker is named; an unclear answer stops the check", async () => {
  const bindings = [{ binding: "RUNNER_A", service: "a" }, { binding: "RUNNER_B", service: "b" }];
  const opts = (statusOf) => ({ account: "acc", token: "t", base: "https://cf", fetchImpl: async (url) => new Response("", { status: statusOf(url) }) });
  assert.deepEqual(await missingWorkers(bindings, opts((u) => (u.includes("/scripts/b/") ? 404 : 200))), [{ binding: "RUNNER_B", service: "b" }]);
  assert.deepEqual(await missingWorkers(bindings, opts(() => 200)), []);
  await assert.rejects(missingWorkers(bindings, opts(() => 500)), /HTTP 500/);
});
