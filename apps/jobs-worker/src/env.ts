export interface Env {
  PLATFORM_DB?: D1Database;
  /** fruit-core-files-<env>: result files of `files` jobs, under org/<orgId>/jobs/. */
  FILES_BUCKET?: R2Bucket;
  /** The drive. Every read and write a job makes goes through it, as the person who asked. */
  FILES_WORKER?: Fetcher;
  BILLING_WORKER?: Fetcher;
  /** One Durable Object per job: it runs the job and retries it from an alarm. */
  JOB_RUNNER?: DurableObjectNamespace;
  /** A runner reachable over HTTP for every app (local and test runs). */
  RUNNER_URL?: string;
  ENVIRONMENT: string;
  // RUNNER_<ID> service bindings (RUNNER_PDF → fruit-pdf-runner-worker-<env>, RUNNER_SAMPLE → the
  // stage stub), one per app with jobs, named by `appBindingName("runner", appId)`, are read by
  // name (./runner.ts); a deploy that names a missing worker fails (tooling/deploy/app-bindings.mjs).
}
