import { appBindingName } from "@fruit/contracts/apps";
import { RUNNER_HEADERS, RUNNER_PROTOCOL, splitBytes, concatBytes, type RunnerLimits, type RunnerOutput, type RunnerOutputEntry, type RunnerRequest } from "@fruit/contracts/runner";
import type { Env } from "./env.js";

// An app's runner (FC4): its runner worker, bound here as RUNNER_<ID> (the manifest's
// `bindings.runner`), spoken to with the runner protocol (@fruit/contracts/runner): POST /run,
// the inputs back to back in the body, the outputs back the same way. RUNNER_URL stands in for
// every app's runner in local and test runs. Pagewell called its one pdf-runner container
// directly (PW4); the container now lives behind fruit-pdf's runner worker (FP3).

export class RunnerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Worth another attempt: the runner was unreachable or failed, not the job's own fault. */
    readonly transient: boolean,
  ) {
    super(message);
  }
}

export interface RunnerJob {
  app: string;
  operation: string;
  options: Record<string, unknown>;
  limits: RunnerLimits;
  /** Public ids, for the runner's logs and its warm instance. */
  job: string;
  org: string;
}

export interface Runner {
  run(job: RunnerJob, inputs: Uint8Array[]): Promise<{ outputs: RunnerOutput[]; pages: number | null }>;
}

/** The warm instance an org's jobs use (PW-99): one per org, so its next job finds it started. */
export const runnerInstanceName = (orgPublicId: string) => `org:${orgPublicId}`;

/** The RUNNER_* bindings this worker has: the registry marks an app whose runner is missing unavailable. */
export function boundRunners(env: Env): string[] {
  return Object.keys(env)
    .filter((k) => /^RUNNER_[A-Z0-9_]+$/.test(k) && typeof (env as unknown as Record<string, { fetch?: unknown }>)[k]?.fetch === "function")
    .sort();
}

/** The app's RUNNER_<ID> service binding, if this worker has it. */
function runnerBinding(env: Env, app: string): Fetcher | null {
  const b = (env as unknown as Record<string, unknown>)[appBindingName("runner", app)];
  return b && typeof (b as { fetch?: unknown }).fetch === "function" ? (b as Fetcher) : null;
}

function target(env: Env, app: string): ((request: Request) => Promise<Response>) | null {
  const binding = runnerBinding(env, app);
  if (binding) return (request) => binding.fetch(request);
  if (env.RUNNER_URL && /^https?:\/\/[^\s]+$/.test(env.RUNNER_URL)) return (request) => fetch(request);
  return null;
}

export function runnerAvailable(env: Env, app: string): boolean {
  return target(env, app) !== null;
}

export function runnerFor(env: Env, app: string): Runner | null {
  const send = target(env, app);
  if (!send) return null;
  const base = runnerBinding(env, app) ? "https://runner" : env.RUNNER_URL!.replace(/\/$/, "");
  return {
    async run(job, inputs) {
      const body = concatBytes(inputs);
      const header: RunnerRequest = {
        protocol: RUNNER_PROTOCOL,
        app: job.app,
        operation: job.operation,
        options: job.options,
        limits: job.limits,
        inputs: inputs.map((b) => b.byteLength),
        instance: runnerInstanceName(job.org),
        job: job.job,
        org: job.org,
      };
      let res: Response;
      try {
        res = await send(
          new Request(`${base}/run`, {
            method: "POST",
            headers: { [RUNNER_HEADERS.run]: JSON.stringify(header), "content-type": "application/octet-stream", "content-length": String(body.byteLength) },
            body: body as Uint8Array<ArrayBuffer>,
          }),
        );
      } catch {
        throw new RunnerError(503, "runner_unavailable", "The app's runner could not be reached", true);
      }
      if (!res.ok) {
        let code = "runner_failed";
        let message = `The app's runner answered ${res.status}`;
        try {
          const b = (await res.json()) as { error?: { code?: string; message?: string } };
          if (typeof b.error?.code === "string") code = b.error.code.slice(0, 64);
          if (typeof b.error?.message === "string") message = b.error.message.slice(0, 500);
        } catch {
          /* not JSON */
        }
        throw new RunnerError(res.status, code, message, res.status >= 500);
      }
      let manifest: RunnerOutputEntry[];
      try {
        manifest = JSON.parse(res.headers.get(RUNNER_HEADERS.outputs) ?? "[]") as RunnerOutputEntry[];
        if (!Array.isArray(manifest) || manifest.some((o) => typeof o?.name !== "string" || typeof o.type !== "string" || typeof o.size !== "number")) throw new Error("shape");
      } catch {
        throw new RunnerError(502, "runner_failed", "The runner's outputs header is not valid", false);
      }
      const parts = splitBytes(new Uint8Array(await res.arrayBuffer()), manifest.map((o) => o.size));
      if (!parts) throw new RunnerError(502, "runner_failed", "The runner's outputs did not add up", true);
      const pages = Number(res.headers.get(RUNNER_HEADERS.pages));
      return { outputs: manifest.map((o, i) => ({ name: o.name, type: o.type, bytes: parts[i]! })), pages: Number.isFinite(pages) && pages > 0 ? pages : null };
    },
  };
}
