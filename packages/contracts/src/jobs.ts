// Wire types for Fruit.work's jobs (PW4; generic since FC4): jobs-worker, behind api-edge's
// /v1/organizations/{org}/jobs facade. A job runs one operation of one app (its manifest's
// `jobs.operations`) in that app's runner (`bindings.runner`, src/runner.ts) on stored versions;
// its result becomes a new version of the document, new documents, or files kept for a day.

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Where a job's result goes when it is a document: the next version of its one input, or new documents beside it. */
export type JobOutputMode = "version" | "document";

export interface CreateJobRequest {
  /** The app whose runner does the work (`pdf`). It must be available and on in the org. */
  app: string;
  /** One of the app's `jobs.operations[].name`. */
  operation: string;
  /** The documents to run on, in order; how many is the operation's `inputs` range. */
  documentIds: string[];
  /** The version of the (single) input to run on; default its current version. */
  version?: number | null;
  /** The operation's options, passed to the runner as they are (at most 32 KB of JSON). */
  options?: Record<string, unknown>;
  /** One of the operation's `outputs`; default the first. */
  output?: JobOutputMode | "files";
}

export interface JobResultFile {
  name: string;
  type: string;
  size: number;
}

export interface PublicJob {
  id: string;
  orgId: string;
  app: string;
  operation: string;
  status: JobStatus;
  documentIds: string[];
  version: number | null;
  output: JobOutputMode | "files";
  /** On success: the documents and versions it made, or the files it keeps. */
  /** textStored: a text job asked to store its text, and whether the drive kept it on the version. */
  result: { documents: Array<{ id: string; version: number }>; files: JobResultFile[]; textStored?: boolean } | null;
  error: { code: string; message: string } | null;
  pages: number | null;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface JobResponse {
  job: PublicJob;
}

export interface ListJobsResponse {
  jobs: PublicJob[];
}

/** Error codes jobs add. A missing document, or one the caller cannot read, is still 404. */
export const JOBS_ERROR_CODES = {
  /** The org already has as many jobs running as its plan allows. 429. */
  JOBS_BUSY: "jobs_busy",
  /** The app's runner is not bound in this environment, or could not be reached. 503. */
  RUNNER_UNAVAILABLE: "runner_unavailable",
  /** The job's price is more than the org's credits (FC8). 402. */
  INSUFFICIENT_CREDITS: "insufficient_credits",
} as const;

/** Per-plan job limits (billing entitlements), with the free tier when a plan sets none. */
export const JOBS_ENTITLEMENTS = {
  pagesPerJob: "jobs.pages_per_job",
  concurrent: "jobs.concurrent",
  cpuSecondsPerJob: "jobs.cpu_seconds_per_job",
} as const;

export const JOBS_FREE_TIER = { pagesPerJob: 200, concurrent: 2, cpuSecondsPerJob: 120, memoryMb: 1024, wallSeconds: 300 } as const;

/** How long a job's result files are kept for download. */
export const JOB_FILES_TTL_HOURS = 24;
