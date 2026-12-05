// The runner protocol (FC4) from both sides: jobs-worker's client (./runner.ts) and an app's
// server (@fruit/app-sdk/runner, used by the stub runner); per-org warm instances (PW-99); and the
// JobRunner Durable Object's start and watchdog.
import { RUNNER_HEADERS, concatBytes, splitBytes } from "@fruit/contracts/runner";
import { parseRunnerRequest, RunnerFailure, serveRunner } from "@fruit/app-sdk/runner";
import { boundRunners, runnerFor, runnerInstanceName, RunnerError } from "@jobs-worker/runner";
import { JobRunner, WATCHDOG_MS } from "@jobs-worker/dispatch";
import { jobsWorld } from "./harness.js";

const LIMITS = { pages: 10, cpuSeconds: 10, memoryMb: 512, wallSeconds: 20 };
const job = (org: string, operation = "echo") => ({ app: "sample", operation, options: {}, limits: LIMITS, job: "job_1", org });
const bytes = (...b: number[]) => Uint8Array.from(b);

describe("the runner protocol", () => {
  it("inputs and outputs cross back to back, split by their sizes", async () => {
    const server = serveRunner(async ({ inputBytes, operation }) => ({
      outputs: inputBytes.map((b, i) => ({ name: `${operation}-${i}.bin`, type: "application/octet-stream", bytes: b.slice().reverse() })),
      pages: 7,
    }));
    const runner = runnerFor({ ENVIRONMENT: "test", RUNNER_SAMPLE: { fetch: server } } as never, "sample")!;
    const out = await runner.run(job("org_a"), [bytes(1, 2, 3), bytes(), bytes(9)]);
    expect(out.pages).toBe(7);
    expect(out.outputs.map((o) => [o.name, [...o.bytes]])).toEqual([
      ["echo-0.bin", [3, 2, 1]],
      ["echo-1.bin", []],
      ["echo-2.bin", [9]],
    ]);
  });

  it("a runner's refusal is final, its failure (5xx) or silence is worth a retry, and a bad answer is caught", async () => {
    const answer = (res: Response | Error) => runnerFor({ ENVIRONMENT: "test", RUNNER_SAMPLE: { fetch: async () => { if (res instanceof Error) throw res; return res; } } } as never, "sample")!;
    const err = async (r: ReturnType<typeof answer>) => r.run(job("org_a"), [bytes(1)]).then(() => null, (e: RunnerError) => [e.code, e.transient]);
    const refused = serveRunner(async () => {
      throw new RunnerFailure(422, "too_many_pages", "over the limit");
    });
    expect(await err(answer(await refused(new Request("https://r/run", { method: "POST", headers: { [RUNNER_HEADERS.run]: JSON.stringify({ protocol: 1, app: "a", operation: "x", options: {}, limits: LIMITS, inputs: [1], instance: "i", job: "j", org: "o" }) }, body: bytes(1) }))))).toEqual(["too_many_pages", false]);
    expect(await err(answer(Response.json({ error: { code: "oom", message: "out of memory" } }, { status: 500 })))).toEqual(["oom", true]);
    expect(await err(answer(new Error("refused")))).toEqual(["runner_unavailable", true]);
    expect(await err(answer(new Response("abc", { headers: { [RUNNER_HEADERS.outputs]: JSON.stringify([{ name: "a", type: "t", size: 9 }]) } })))).toEqual(["runner_failed", true]);
    expect(await err(answer(new Response("abc", { headers: { [RUNNER_HEADERS.outputs]: "not json" } })))).toEqual(["runner_failed", false]);
  });

  it("the server refuses what is not a runner request", async () => {
    const server = serveRunner(async () => ({ outputs: [] }));
    expect((await server(new Request("https://r/health"))).status).toBe(200);
    expect((await server(new Request("https://r/other", { method: "POST" }))).status).toBe(404);
    expect((await server(new Request("https://r/run"))).status).toBe(405);
    expect((await server(new Request("https://r/run", { method: "POST", headers: { [RUNNER_HEADERS.run]: '{"protocol":2}' } }))).status).toBe(400);
    const header = JSON.stringify({ protocol: 1, app: "a", operation: "x", options: {}, limits: LIMITS, inputs: [5], instance: "i", job: "j", org: "o" });
    expect((await server(new Request("https://r/run", { method: "POST", headers: { [RUNNER_HEADERS.run]: header }, body: bytes(1) }))).status).toBe(400);
    expect(parseRunnerRequest(header)).toMatchObject({ protocol: 1, inputs: [5] });
    expect(parseRunnerRequest("{")).toBeNull();
    const crash = serveRunner(async () => {
      throw new Error("boom");
    });
    const res = await crash(new Request("https://r/run", { method: "POST", headers: { [RUNNER_HEADERS.run]: header }, body: bytes(1, 2, 3, 4, 5) }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "runner_failed", message: "The runner failed" } });
  });

  it("splitBytes refuses sizes that do not add up", () => {
    expect(splitBytes(bytes(1, 2, 3), [1, 1])).toBeNull();
    expect(splitBytes(bytes(1, 2), [1, -1, 2])).toBeNull();
    expect(splitBytes(concatBytes([bytes(1), bytes(2, 3)]), [1, 2])!.map((p) => [...p])).toEqual([[1], [2, 3]]);
  });
});

describe("one warm runner instance per organization (PW-99)", () => {
  it("an org's jobs name its own instance; another org's another", async () => {
    const seen: string[] = [];
    const fetcher = {
      fetch: async (req: Request) => {
        seen.push(parseRunnerRequest(req.headers.get(RUNNER_HEADERS.run))!.instance);
        return new Response(new Uint8Array(0), { headers: { [RUNNER_HEADERS.outputs]: "[]" } });
      },
    };
    const runner = runnerFor({ ENVIRONMENT: "test", RUNNER_SAMPLE: fetcher } as never, "sample")!;
    await runner.run(job("org_a"), []);
    await runner.run(job("org_a"), []);
    await runner.run(job("org_b"), []);
    expect(seen).toEqual([runnerInstanceName("org_a"), runnerInstanceName("org_a"), runnerInstanceName("org_b")]);
  });

  it("an app's runner is found by its binding name; RUNNER_URL stands in locally; others have none", () => {
    const f = { fetch: async () => new Response() };
    expect(runnerFor({ ENVIRONMENT: "t", RUNNER_SAMPLE: f } as never, "sample")).not.toBeNull();
    expect(runnerFor({ ENVIRONMENT: "t", RUNNER_SAMPLE: f } as never, "pdf")).toBeNull();
    expect(runnerFor({ ENVIRONMENT: "t", RUNNER_URL: "http://localhost:8080" } as never, "pdf")).not.toBeNull();
    expect(boundRunners({ ENVIRONMENT: "t", RUNNER_SAMPLE: f, RUNNER_MULTI_WORD: f, RUNNER_URL: "http://x", FILES_WORKER: f } as never)).toEqual(["RUNNER_MULTI_WORD", "RUNNER_SAMPLE"]);
  });
});

function fakeState() {
  const store = new Map<string, unknown>();
  const pending: Promise<unknown>[] = [];
  const s = {
    alarm: null as number | null,
    pending,
    storage: {
      get: async (k: string) => store.get(k),
      put: async (k: string, v: unknown) => void store.set(k, v),
      deleteAll: async () => void store.clear(),
      setAlarm: async (at: number) => void (s.alarm = at),
      deleteAlarm: async () => void (s.alarm = null),
    },
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    store,
  };
  return s;
}

describe("a job starts at once (PW-99)", () => {
  it("runs from /start without waiting for an alarm; when it is done, the watchdog is cleared", async () => {
    const w = jobsWorld();
    const state = fakeState();
    const runner = new JobRunner(state as never, w.env as never);
    const before = Date.now();
    const res = await runner.fetch(new Request("https://job-runner/start", { method: "POST", body: JSON.stringify({ orgId: "00000000-0000-4000-8000-000000000001", jobId: "00000000-0000-4000-8000-0000000000aa" }) }));
    expect(res.status).toBe(202);
    expect(state.alarm).toBeGreaterThanOrEqual(before + WATCHDOG_MS);
    expect(state.pending).toHaveLength(1);
    await Promise.all(state.pending);
    expect(state.store.size).toBe(0);
    expect(state.alarm).toBeNull();
  });

  it("the watchdog does not start a second run while the first is going", async () => {
    const w = jobsWorld();
    const state = fakeState();
    const runner = new JobRunner(state as never, w.env as never);
    await runner.fetch(new Request("https://job-runner/start", { method: "POST", body: JSON.stringify({ orgId: "00000000-0000-4000-8000-000000000001", jobId: "00000000-0000-4000-8000-0000000000bb" }) }));
    const t = Date.now();
    await runner.alarm();
    expect(state.alarm).toBeGreaterThanOrEqual(t + WATCHDOG_MS);
    await Promise.all(state.pending);
    expect(state.store.size).toBe(0);
  });
});
