// @fruit/app-sdk/runner — the runner side of the runner protocol (@fruit/contracts/runner, FC4).
//
// An app's runner worker (fruit-pdf's pdf-runner-worker; core's stage stub) is reached only by
// core's jobs-worker over its RUNNER_<ID> service binding, on POST /run. `serveRunner` parses the
// request, hands the operation its inputs, and packs whatever it returns:
//
//   export default { fetch: serveRunner(async ({ operation, options, inputs }) => ({ outputs: [...] })) };
//
// Throw `RunnerFailure` to end the job with a code (4xx) or ask for a retry (5xx).
import {
  RUNNER_HEADERS,
  RUNNER_PROTOCOL,
  concatBytes,
  splitBytes,
  type RunnerOutput,
  type RunnerOutputEntry,
  type RunnerRequest,
} from "@fruit/contracts/runner";

export interface RunnerCall extends RunnerRequest {
  /** The inputs' bytes, in order. */
  inputBytes: Uint8Array[];
}

export interface RunnerResult {
  outputs: RunnerOutput[];
  /** What the job processed (pages, for PDF), if the runner counts. */
  pages?: number | null;
}

export class RunnerFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const failure = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { "content-type": "application/json" } });

/** Parse a runner request's header; null when it is not one this protocol version understands. */
export function parseRunnerRequest(header: string | null): RunnerRequest | null {
  if (!header) return null;
  try {
    const r = JSON.parse(header) as RunnerRequest;
    const ok =
      r.protocol === RUNNER_PROTOCOL &&
      typeof r.app === "string" &&
      typeof r.operation === "string" &&
      typeof r.options === "object" && r.options !== null && !Array.isArray(r.options) &&
      typeof r.limits === "object" && r.limits !== null &&
      Array.isArray(r.inputs) &&
      typeof r.instance === "string" &&
      typeof r.job === "string" &&
      typeof r.org === "string";
    return ok ? r : null;
  } catch {
    return null;
  }
}

/** A fetch handler for a runner worker: POST /run, plus GET /health. */
export function serveRunner(handle: (call: RunnerCall) => Promise<RunnerResult>): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") return Response.json({ ok: true, protocol: RUNNER_PROTOCOL });
    if (url.pathname !== "/run") return failure(404, "not_found", "Not found");
    if (request.method !== "POST") return failure(405, "unsupported", "Method not allowed");
    const run = parseRunnerRequest(request.headers.get(RUNNER_HEADERS.run));
    if (!run) return failure(400, "bad_request", `${RUNNER_HEADERS.run} is missing or not protocol ${RUNNER_PROTOCOL}`);
    const inputBytes = splitBytes(new Uint8Array(await request.arrayBuffer()), run.inputs);
    if (!inputBytes) return failure(400, "bad_request", "The inputs do not add up to the body");
    let result: RunnerResult;
    try {
      result = await handle({ ...run, inputBytes });
    } catch (e) {
      if (e instanceof RunnerFailure) return failure(e.status, e.code, e.message);
      return failure(500, "runner_failed", "The runner failed");
    }
    const entries: RunnerOutputEntry[] = result.outputs.map((o) => ({ name: o.name, type: o.type, size: o.bytes.byteLength }));
    const headers = new Headers({ "content-type": "application/octet-stream", [RUNNER_HEADERS.outputs]: JSON.stringify(entries) });
    if (result.pages) headers.set(RUNNER_HEADERS.pages, String(result.pages));
    return new Response(concatBytes(result.outputs.map((o) => o.bytes)) as Uint8Array<ArrayBuffer>, { status: 200, headers });
  };
}
