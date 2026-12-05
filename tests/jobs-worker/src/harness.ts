// jobs-worker over the REAL files-worker: one SQLite engine with every migration (D1 is SQLite),
// one in-memory R2, the real policy engine; jobs reach the drive through files-worker's own router
// as the person a job acts for. The app is the sample app (tooling/e2e/fixtures/sample-app.json),
// registered in the same database; its runner is the real stub runner behind RUNNER_SAMPLE, so
// every job crosses the runner protocol. Failures can be injected in front of it.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNNER_HEADERS, type RunnerRequest } from "@fruit/contracts/runner";
import type { AppManifest } from "@fruit/contracts/apps";
import { route as filesRoute } from "@files-worker/router";
import { route as jobsRoute } from "@jobs-worker/router";
import { runJob, type ExecuteDeps, type Outcome } from "@jobs-worker/execute";
import { driveFor } from "@jobs-worker/drive";
import { jobLimits } from "@jobs-worker/limits";
import { runnerFor } from "@jobs-worker/runner";
import { jobCredits } from "@jobs-worker/credits";
import { toPublic } from "@jobs-worker/ids";
import type { Env as JobsEnv } from "@jobs-worker/env";
import stubRunner from "@stub-runner/index";
import { createAppsRepository } from "@saas/db/apps";
import { createSqlExecutor } from "@saas/db/d1";
import { createEventsRepository } from "@saas/db/events";
import { createJobsRepository } from "@saas/db/jobs";
import type { Uuid } from "@saas/db/ids";
import { fixturePdf, world as filesWorld, type World as FilesWorld } from "../../files-worker/src/harness.js";

export { fixturePdf };

const here = dirname(fileURLToPath(import.meta.url));
export const SAMPLE: AppManifest = JSON.parse(readFileSync(resolve(here, "../../../tooling/e2e/fixtures/sample-app.json"), "utf8"));

/** What reached the runner, and failures to answer with instead (status, code, message). */
export class RunnerTap {
  calls: RunnerRequest[] = [];
  failures: Array<{ status: number; code: string; message: string } | "unreachable"> = [];
  readonly fetcher = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      this.calls.push(JSON.parse(req.headers.get(RUNNER_HEADERS.run) ?? "{}") as RunnerRequest);
      const next = this.failures.shift();
      if (next === "unreachable") throw new Error("connection refused");
      if (next) return Response.json({ error: { code: next.code, message: next.message } }, { status: next.status });
      return stubRunner.fetch(req);
    },
  } as unknown as Fetcher;
}

export interface JobsWorld {
  files: FilesWorld;
  env: JobsEnv;
  runner: RunnerTap;
  queued: Array<{ orgId: Uuid; jobId: Uuid }>;
  request(method: string, path: string, init?: { user?: string; email?: string; json?: unknown }): Promise<Response>;
  /** Run every captured job once; returns their outcomes. */
  runQueued(): Promise<Outcome[]>;
  run(orgId: Uuid, jobId: Uuid): Promise<Outcome>;
  /** Register an app's manifest in the registry, as config-worker would. */
  register(manifest: AppManifest): Promise<void>;
  /** An org admin's choice: the app on or off in an org. */
  setEnabled(orgId: string, appId: string, enabled: boolean): Promise<void>;
}

export function jobsWorld(limits: Record<string, number | null> = {}, opts: { runner?: boolean; register?: boolean } = {}): JobsWorld {
  const files = filesWorld(limits);
  const filesFetcher = {
    fetch: (input: string | Request, init?: RequestInit) => filesRoute(input instanceof Request ? input : new Request(input, init), files.env, files.now),
  } as unknown as Fetcher;
  const runner = new RunnerTap();
  const env: JobsEnv = {
    ENVIRONMENT: "test",
    PLATFORM_DB: files.env.PLATFORM_DB!,
    FILES_BUCKET: files.env.FILES_BUCKET!,
    FILES_WORKER: filesFetcher,
    BILLING_WORKER: files.env.BILLING_WORKER!,
    ...(opts.runner === false ? {} : { RUNNER_SAMPLE: runner.fetcher }),
  } as JobsEnv;
  const queued: JobsWorld["queued"] = [];
  const executor = () => createSqlExecutor(env.PLATFORM_DB as never);
  const deps = (): ExecuteDeps => {
    const ex = executor();
    return {
      repo: createJobsRepository(ex),
      events: createEventsRepository(ex),
      bucket: env.FILES_BUCKET ?? null,
      runner: (job) => runnerFor(env, job.appId),
      drive: (job) => driveFor(env, toPublic("org", job.orgId), { subjectId: job.createdBy, subjectType: "user", email: job.actorEmail }, "req_job"),
      limits: (job) => jobLimits(env, toPublic("org", job.orgId), "req_job"),
      credits: jobCredits(ex, env, "req_job"),
      requestId: "req_job",
      now: () => files.now,
    };
  };
  const w: JobsWorld = {
    files,
    env,
    runner,
    queued,
    async request(method, path, init = {}) {
      const headers: Record<string, string> = {};
      if (init.user) {
        headers["x-actor-subject-id"] = init.user;
        headers["x-actor-subject-type"] = "user";
        if (init.email) headers["x-actor-email"] = init.email;
      }
      let body: string | null = null;
      if (init.json !== undefined) {
        body = JSON.stringify(init.json);
        headers["content-type"] = "application/json";
      }
      return jobsRoute(new Request(`http://jobs${path}`, { method, headers, body }), env, files.now, {
        dispatch: async (orgId, jobId) => {
          queued.push({ orgId, jobId });
          return true;
        },
      });
    },
    async runQueued() {
      const out: Outcome[] = [];
      while (queued.length) {
        const { orgId, jobId } = queued.shift()!;
        out.push(await runJob(deps(), orgId, jobId));
      }
      return out;
    },
    run: (orgId, jobId) => runJob(deps(), orgId, jobId),
    async register(manifest) {
      await createAppsRepository(executor()).registerApp({
        id: manifest.id,
        name: manifest.name,
        manifest,
        manifestHash: `test-${manifest.id}`,
        contractsVersion: "test",
        status: "available",
        registeredBy: "test",
        fileTypes: manifest.fileTypes,
        now: files.now,
      });
    },
    async setEnabled(orgId, appId, enabled) {
      await createAppsRepository(executor()).setOrgApp({ orgId, appId, enabled, updatedBy: "test", now: files.now });
    },
  };
  return w;
}
