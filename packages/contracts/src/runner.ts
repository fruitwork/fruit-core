// The runner protocol (FC4): how core's jobs-worker hands one job to an app's runner worker
// (the `bindings.runner` its manifest names, bound in jobs-worker as `RUNNER_<ID>`), and how the
// runner answers. One route, POST /run; inputs go in the body back to back, outputs come back the
// same way. Bytes only: the runner never reaches the drive, the database or the network for a job.
//
//   → POST /run   x-fruit-run: RunnerRequest (JSON)     body: input 0 ‖ input 1 ‖ …
//   ← 200         x-fruit-outputs: RunnerOutputEntry[]  body: output 0 ‖ output 1 ‖ …
//                 x-fruit-pages: n (optional, what the job processed; billing and limits)
//   ← 4xx/5xx     {"error": {"code", "message"}}; 5xx (and no answer) are retried, 4xx end the job
//
// Pagewell's pdf-runner spoke the same shape under `x-pagewell-*` (PW4).

export const RUNNER_PROTOCOL = 1;

export const RUNNER_HEADERS = {
  run: "x-fruit-run",
  outputs: "x-fruit-outputs",
  pages: "x-fruit-pages",
} as const;

/** A `files` output named this, carrying `{pages: [{page, text}]}`, is stored as the version's text when the job asks (`options.store`). */
export const RUNNER_TEXT_OUTPUT = "text.json";

export interface RunnerLimits {
  pages: number;
  cpuSeconds: number;
  memoryMb: number;
  wallSeconds: number;
}

export interface RunnerRequest {
  protocol: typeof RUNNER_PROTOCOL;
  app: string;
  operation: string;
  options: Record<string, unknown>;
  limits: RunnerLimits;
  /** Each input's length in bytes, in order. */
  inputs: number[];
  /** Which warm instance to use: one per org (`org:<orgId>`, PW-99), so an org's next job finds it started. */
  instance: string;
  /** The job and its org (public ids), for the runner's logs. */
  job: string;
  org: string;
}

export interface RunnerOutputEntry {
  name: string;
  /** Media type. */
  type: string;
  size: number;
}

export interface RunnerOutput {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** Inputs or outputs back to back, as the body carries them. */
export function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** Cut a body into parts of the given sizes; null when the sizes do not add up to it. */
export function splitBytes(body: Uint8Array, sizes: number[]): Uint8Array[] | null {
  if (sizes.some((s) => !Number.isInteger(s) || s < 0) || sizes.reduce((n, s) => n + s, 0) !== body.byteLength) return null;
  let at = 0;
  return sizes.map((s) => {
    const part = body.subarray(at, at + s);
    at += s;
    return part;
  });
}
