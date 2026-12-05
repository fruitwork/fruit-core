import { toPublic } from "@jobs-worker/ids";
import { sweep } from "@jobs-worker/cron";
import { documentName } from "@jobs-worker/execute";
import type { Uuid } from "@saas/db/ids";
import { fixturePdf, jobsWorld, SAMPLE, type JobsWorld } from "./harness.js";

// Generic jobs (FC4) through jobs-worker's router, run against the real files-worker and the real
// stub runner: the registry decides what may run, the drive who may run it; results land as
// versions, documents or files; retries, limits, conflicts and cross-org isolation.

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const A = `/v1/organizations/${toPublic("org", ORG_A)}`;
const B = `/v1/organizations/${toPublic("org", ORG_B)}`;
const ALICE = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; // owner of A
const VERA = "usr_cccccccccccccccccccccccccccccccc"; // viewer of A
const BOB = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"; // owner of B
const GUEST = "usr_99999999999999999999999999999999";

type Json = { data: Record<string, any>; error?: { code: string; message: string; details?: { fields?: Record<string, string[]> } } }; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = async (res: Response) => (await res.json()) as Json;

async function setup(limits: Record<string, number | null> = {}, opts: { runner?: boolean; register?: boolean } = {}): Promise<JobsWorld> {
  const w = jobsWorld(limits, opts);
  if (opts.register !== false) await w.register(SAMPLE);
  w.files.directory.add(ALICE, ORG_A, "owner");
  w.files.directory.add(VERA, ORG_A, "viewer");
  w.files.directory.add(BOB, ORG_B, "owner");
  return w;
}

async function upload(w: JobsWorld, name: string, folderId?: string, base = A, user = ALICE) {
  const q = new URLSearchParams({ name, ...(folderId ? { folderId } : {}) });
  const res = await w.files.request("POST", `${base}/documents?${q}`, { user, body: fixturePdf(3, name), headers: { "content-type": "application/pdf" } });
  expect(res.status).toBe(201);
  return (await json(res)).data.document as { id: string; currentVersion: number; folderId: string | null };
}
const create = (w: JobsWorld, body: Record<string, unknown>, user = ALICE, base = A, email?: string) =>
  w.request("POST", `${base}/jobs`, { user, json: { app: "sample", ...body }, ...(email ? { email } : {}) });
const jobOf = async (w: JobsWorld, id: string, user = ALICE) => (await json(await w.request("GET", `${A}/jobs/${id}`, { user }))).data.job;
const uuidOf = (publicId: string) => publicId.replace(/^[a-z]+_/, "").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") as Uuid;

describe("running an app's jobs through its runner", () => {
  it("echo as a new version: queued, run once over the runner protocol, the next version holds the result", async () => {
    const w = await setup();
    const doc = await upload(w, "Echo me.pdf");
    const res = await create(w, { operation: "echo", documentIds: [doc.id], options: { note: "hi" } });
    expect(res.status).toBe(202);
    const job = (await json(res)).data.job;
    expect(job).toMatchObject({ app: "sample", operation: "echo", status: "queued", documentIds: [doc.id], version: 1, output: "version" });
    expect(await w.runQueued()).toEqual(["done"]);
    expect(w.runner.calls).toEqual([
      expect.objectContaining({
        protocol: 1,
        app: "sample",
        operation: "echo",
        options: { note: "hi" },
        inputs: [fixturePdf(3, "Echo me.pdf").byteLength],
        instance: `org:${toPublic("org", ORG_A)}`,
        job: job.id,
        org: toPublic("org", ORG_A),
        limits: expect.objectContaining({ pages: 200, cpuSeconds: 120 }),
      }),
    ]);
    const done = await jobOf(w, job.id);
    expect(done).toMatchObject({ status: "succeeded", result: { documents: [{ id: doc.id, version: 2 }], files: [] }, pages: 1 });
    const versions = (await json(await w.files.request("GET", `${A}/documents/${doc.id}/versions`, { user: ALICE }))).data.versions;
    expect(versions[0]).toMatchObject({ version: 2, createdBy: ALICE });
    // The same job is never run twice; a finished job keeps none of its options.
    expect(await w.run(ORG_A as Uuid, uuidOf(job.id))).toBe("skipped");
    expect(w.files.db.prepare("SELECT app_id, options_json FROM jobs_jobs").all()).toEqual([{ app_id: "sample", options_json: "{}" }]);
  });

  it("documents land beside the first input, named for the operation, once per upload key", async () => {
    const w = await setup();
    const folder = (await json(await w.files.request("POST", `${A}/folders`, { user: ALICE, json: { name: "Work" } }))).data.folder;
    const one = await upload(w, "One.pdf", folder.id);
    const two = await upload(w, "Two.pdf");
    const c = (await json(await create(w, { operation: "copies", documentIds: [one.id, two.id] }))).data.job;
    expect(c.output).toBe("document");
    const e = (await json(await create(w, { operation: "echo", documentIds: [two.id], output: "document" }))).data.job;
    await w.runQueued();
    expect((await jobOf(w, c.id)).result.documents).toHaveLength(2);
    const inFolder = (await json(await w.files.request("GET", `${A}/folders/${folder.id}`, { user: ALICE }))).data.documents.map((d: { name: string }) => d.name);
    expect(inFolder).toEqual(expect.arrayContaining(["One (copies, 1 of 2).pdf", "One (copies, 2 of 2).pdf"]));
    const root = (await json(await w.files.request("GET", `${A}/folders`, { user: ALICE }))).data.documents.map((d: { name: string }) => d.name);
    expect(root).toContain("Two (echo).pdf");
    expect((await jobOf(w, e.id)).result.documents[0].version).toBe(1);

    // A retry of a job that already made its documents (a crash before it was marked done)
    // gets the same documents back from the drive, not copies.
    const again = (await json(await create(w, { operation: "copies", documentIds: [one.id] }))).data.job;
    const { orgId, jobId } = w.queued.splice(0)[0]!;
    expect(await w.run(orgId, jobId)).toBe("done");
    const made = (await jobOf(w, again.id)).result.documents[0].id;
    w.files.db.prepare("UPDATE jobs_jobs SET status = 'queued' WHERE id = ?").run(jobId);
    expect(await w.run(orgId, jobId)).toBe("done");
    expect((await jobOf(w, again.id)).result.documents[0].id).toBe(made);
  });

  it("files are kept a day for whoever may read the document, served as downloads, then removed", async () => {
    const w = await setup();
    const doc = await upload(w, "Stats.pdf");
    const job = (await json(await create(w, { operation: "stats", documentIds: [doc.id] }))).data.job;
    expect(job.output).toBe("files");
    await w.runQueued();
    const done = await jobOf(w, job.id);
    expect(done.result.files.map((f: { name: string }) => f.name)).toEqual(["stats.json", "text.json"]);
    const file = await w.request("GET", `${A}/jobs/${job.id}/files/stats.json`, { user: VERA });
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/json");
    expect(file.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(((await file.json()) as { inputs: unknown[] }).inputs).toHaveLength(1);
    expect((await w.request("GET", `${A}/jobs/${job.id}/files/../../x`, { user: ALICE })).status).toBe(404);
    expect((await w.request("GET", `${A}/jobs/${job.id}/files/nope.json`, { user: ALICE })).status).toBe(404);

    const later = new Date(w.files.now.getTime() + 25 * 3_600_000);
    expect(await sweep(w.env, later)).toEqual({ lost: 0, filesRemoved: 2, creditsReleased: 0 });
    expect([...w.files.bucket.objects.keys()].filter((k) => k.includes("/jobs/"))).toHaveLength(0);
  });

  it("store keeps a text.json output on the version for Ask — for someone who may write, not a viewer", async () => {
    const w = await setup();
    const doc = await upload(w, "Never opened.pdf");
    const textOf = (user: string) => w.files.request("GET", `${A}/documents/${doc.id}/versions/1/text`, { user });
    const viewer = (await json(await create(w, { operation: "stats", documentIds: [doc.id], options: { store: true } }, VERA))).data.job;
    await w.runQueued();
    expect(await jobOf(w, viewer.id, VERA)).toMatchObject({ status: "succeeded", result: { textStored: false } });
    expect((await textOf(ALICE)).status).toBe(404);
    const owner = (await json(await create(w, { operation: "stats", documentIds: [doc.id], options: { store: true } }))).data.job;
    await w.runQueued();
    expect(await jobOf(w, owner.id)).toMatchObject({ status: "succeeded", result: { textStored: true } });
    expect(await (await textOf(VERA)).json()).toEqual({ pages: [{ page: 1, text: "stub runner stats: 1 input(s)" }] });
  });

  it("a document's activity shows the job starting and finishing", async () => {
    const w = await setup();
    const doc = await upload(w, "Tracked.pdf");
    w.files.now = new Date(w.files.now.getTime() + 1000);
    await create(w, { operation: "echo", documentIds: [doc.id] });
    w.files.now = new Date(w.files.now.getTime() + 1000);
    await w.runQueued();
    const types = (await json(await w.files.request("GET", `${A}/documents/${doc.id}/activity`, { user: ALICE }))).data.entries.map((e: { type: string }) => e.type);
    expect(types.slice(0, 2).sort()).toEqual(["job.succeeded", "version.created"]);
    expect(types.slice(2)).toEqual(["job.created", "document.created"]);
  });
});

describe("the registry decides what may run", () => {
  it("refuses an unknown app, an operation its manifest does not declare, the wrong input count and an output it does not allow", async () => {
    const w = await setup();
    const doc = await upload(w, "Valid.pdf");
    const many = await Promise.all([1, 2, 3, 4, 5].map((i) => upload(w, `Many ${i}.pdf`)));
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ app: "nope", operation: "echo", documentIds: [doc.id] }, "app"],
      [{ app: "Bad App", operation: "echo", documentIds: [doc.id] }, "app"],
      [{ operation: "ocr", documentIds: [doc.id] }, "operation"],
      [{ operation: "Echo!", documentIds: [doc.id] }, "operation"],
      [{ operation: "copies", documentIds: [doc.id, ...many.map((d) => d.id)] }, "documentIds"],
      [{ operation: "echo", documentIds: [doc.id, many[0]!.id] }, "documentIds"],
      [{ operation: "echo", documentIds: [doc.id, doc.id] }, "documentIds"],
      [{ operation: "echo", documentIds: ["nope"] }, "documentIds"],
      [{ operation: "echo", documentIds: [doc.id], output: "files" }, "output"],
      [{ operation: "echo", documentIds: [doc.id], version: 9 }, "version"],
      [{ operation: "echo", documentIds: [doc.id], options: [] }, "options"],
      [{ operation: "echo", documentIds: [doc.id], options: { blob: "x".repeat(33_000) } }, "options"],
    ];
    for (const [body, field] of cases) {
      const res = await create(w, body);
      expect({ body: Object.keys(body), status: res.status }).toEqual({ body: Object.keys(body), status: 422 });
      expect(Object.keys((await json(res)).error?.details?.fields ?? {})).toContain(field);
    }
    expect((await w.request("POST", `${A}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [doc.id] } })).status).toBe(401);
    expect((await w.request("PUT", `${A}/jobs`, { user: ALICE })).status).toBe(405);
    expect(w.queued).toHaveLength(0);
  });

  it("an app that is not registered takes no jobs; one an org turned off reads as not found there only", async () => {
    const unregistered = await setup({}, { register: false });
    const d = await upload(unregistered, "Nowhere.pdf");
    expect((await create(unregistered, { operation: "echo", documentIds: [d.id] })).status).toBe(422);

    const w = await setup();
    const docA = await upload(w, "A.pdf");
    const docB = await upload(w, "B.pdf", undefined, B, BOB);
    await w.setEnabled(ORG_A, "sample", false);
    expect((await create(w, { operation: "echo", documentIds: [docA.id] })).status).toBe(404);
    expect((await create(w, { operation: "echo", documentIds: [docB.id] }, BOB, B)).status).toBe(202);
    await w.setEnabled(ORG_A, "sample", true);
    expect((await create(w, { operation: "echo", documentIds: [docA.id] })).status).toBe(202);
  });

  it("without the app's runner bound here, its jobs are refused up front", async () => {
    const w = await setup({}, { runner: false });
    const doc = await upload(w, "No runner.pdf");
    const res = await create(w, { operation: "stats", documentIds: [doc.id] });
    expect(res.status).toBe(503);
    expect((await json(res)).error?.code).toBe("runner_unavailable");
    expect((await json(await w.request("GET", "/health"))).data.runners).toEqual([]);
  });
});

describe("who may run what", () => {
  it("a viewer may make files, not a new version; another org's member and an uninvited guest get 404", async () => {
    const w = await setup();
    const doc = await upload(w, "Shared.pdf");
    expect((await create(w, { operation: "stats", documentIds: [doc.id] }, VERA)).status).toBe(202);
    expect((await create(w, { operation: "echo", documentIds: [doc.id] }, VERA)).status).toBe(404);
    expect((await create(w, { operation: "echo", documentIds: [doc.id] }, BOB)).status).toBe(404);
    expect((await create(w, { operation: "stats", documentIds: [doc.id] }, GUEST, A, "guest@example.com")).status).toBe(404);
  });

  it("a guest works on what was shared with them; once the share is gone, the job fails and saves nothing", async () => {
    const w = await setup();
    const doc = await upload(w, "For a guest.pdf");
    await w.files.request("POST", `${A}/documents/${doc.id}/grants`, { user: ALICE, json: { email: "guest@example.com", role: "editor", notify: false } });
    const first = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }, GUEST, A, "guest@example.com"))).data.job;
    await w.runQueued();
    expect((await jobOf(w, first.id, GUEST)).status).toBe("succeeded");
    const second = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }, GUEST, A, "guest@example.com"))).data.job;
    const guests = (await json(await w.files.request("GET", `${A}/guests`, { user: ALICE }))).data.guests;
    await w.files.request("DELETE", `${A}/guests/${guests[0].id}`, { user: ALICE });
    await w.runQueued();
    expect(await jobOf(w, second.id, ALICE)).toMatchObject({ status: "failed", error: { code: "not_found" } });
    expect((await json(await w.files.request("GET", `${A}/documents/${doc.id}/versions`, { user: ALICE }))).data.versions).toHaveLength(2);
  });

  it("a job is seen by its creator and readers of its document; only its creator cancels it", async () => {
    const w = await setup();
    const doc = await upload(w, "Seen.pdf");
    const job = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }))).data.job;
    expect((await w.request("GET", `${A}/jobs/${job.id}`, { user: VERA })).status).toBe(200);
    expect((await w.request("GET", `${A}/jobs/${job.id}`, { user: BOB })).status).toBe(404);
    expect((await w.request("POST", `${A}/jobs/${job.id}/cancel`, { user: VERA })).status).toBe(404);
    expect((await json(await w.request("POST", `${A}/jobs/${job.id}/cancel`, { user: ALICE }))).data.job.status).toBe("canceled");
    expect(await w.runQueued()).toEqual(["skipped"]);
    expect((await w.request("POST", `${A}/jobs/${job.id}/cancel`, { user: ALICE })).status).toBe(409);
    expect((await json(await w.request("GET", `${A}/jobs`, { user: ALICE }))).data.jobs.map((j: { id: string }) => j.id)).toEqual([job.id]);
    expect((await json(await w.request("GET", `${A}/jobs`, { user: VERA }))).data.jobs).toEqual([]);
    expect((await json(await w.request("GET", `${A}/jobs?documentId=${doc.id}`, { user: VERA }))).data.jobs).toHaveLength(1);
    expect((await w.request("GET", `${A}/jobs?documentId=${doc.id}`, { user: BOB })).status).toBe(404);
  });

  it("a reader of only some of a job's documents does not see it or its files (FC10)", async () => {
    const w = await setup();
    const shared = await upload(w, "Shared.pdf");
    const secret = await upload(w, "Secret.pdf");
    await w.files.request("POST", `${A}/documents/${shared.id}/grants`, { user: ALICE, json: { email: "guest@example.com", role: "viewer", notify: false } });
    const job = (await json(await create(w, { operation: "stats", documentIds: [shared.id, secret.id] }))).data.job;
    await w.runQueued();
    expect((await jobOf(w, job.id)).status).toBe("succeeded");
    const asGuest = { user: GUEST, email: "guest@example.com" };
    expect((await w.request("GET", `${A}/jobs/${job.id}`, asGuest)).status).toBe(404);
    expect((await w.request("GET", `${A}/jobs/${job.id}/files/result.json`, asGuest)).status).toBe(404);
    expect((await json(await w.request("GET", `${A}/jobs?documentId=${shared.id}`, asGuest))).data.jobs).toEqual([]);
    // A member who reads both still sees it.
    expect((await w.request("GET", `${A}/jobs/${job.id}`, { user: VERA })).status).toBe(200);
  });
});

describe("limits, failures and retries", () => {
  it("the plan's concurrency limit refuses another job while two are queued or running", async () => {
    const w = await setup();
    const doc = await upload(w, "Busy.pdf");
    expect((await create(w, { operation: "stats", documentIds: [doc.id] })).status).toBe(202);
    expect((await create(w, { operation: "stats", documentIds: [doc.id] })).status).toBe(202);
    const third = await create(w, { operation: "stats", documentIds: [doc.id] });
    expect(third.status).toBe(429);
    expect((await json(third)).error?.code).toBe("jobs_busy");
    await w.runQueued();
    expect((await create(w, { operation: "stats", documentIds: [doc.id] })).status).toBe(202);
  });

  it("the plan's limits go to the runner", async () => {
    const w = await setup({ "jobs.pages_per_job": 1000, "jobs.cpu_seconds_per_job": 240, "jobs.concurrent": 5 });
    const doc = await upload(w, "Big plan.pdf");
    await create(w, { operation: "stats", documentIds: [doc.id] });
    await w.runQueued();
    expect(w.runner.calls[0]!.limits).toMatchObject({ pages: 1000, cpuSeconds: 240, wallSeconds: 480 });
  });

  it("a runner that cannot be reached or fails (5xx) is retried; a refusal (4xx) ends the job with its code", async () => {
    const w = await setup();
    const doc = await upload(w, "Flaky.pdf");
    const job = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }))).data.job;
    w.runner.failures.push("unreachable", { status: 503, code: "busy", message: "warming up" });
    const { orgId, jobId } = w.queued.splice(0)[0]!;
    expect(await w.run(orgId, jobId)).toBe("retry");
    expect(await w.run(orgId, jobId)).toBe("retry");
    expect((await jobOf(w, job.id)).status).toBe("queued");
    expect(await w.run(orgId, jobId)).toBe("done");
    expect((await jobOf(w, job.id)).status).toBe("succeeded");

    const refused = (await json(await create(w, { operation: "fail", documentIds: [doc.id] }))).data.job;
    await w.runQueued();
    expect(await jobOf(w, refused.id)).toMatchObject({ status: "failed", error: { code: "stub_refused", message: "The stub runner refuses this job on purpose" } });
  });

  it("a save made while the job ran wins: the job fails with version_conflict and saves nothing", async () => {
    const w = await setup();
    const doc = await upload(w, "Contended.pdf");
    const job = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }))).data.job;
    await w.files.request("POST", `${A}/documents/${doc.id}/versions`, { user: ALICE, body: fixturePdf(1, "someone"), headers: { "content-type": "application/pdf", "x-fruit-core-base-version": "1" } });
    await w.runQueued();
    expect(await jobOf(w, job.id)).toMatchObject({ status: "failed", error: { code: "version_conflict" } });
    const versions = (await json(await w.files.request("GET", `${A}/documents/${doc.id}/versions`, { user: ALICE }))).data.versions;
    expect(versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  });

  it("a job whose runner died is failed by the sweep", async () => {
    const w = await setup();
    const doc = await upload(w, "Lost.pdf");
    const job = (await json(await create(w, { operation: "stats", documentIds: [doc.id] }))).data.job;
    w.files.db.prepare(`UPDATE jobs_jobs SET status = 'running', started_at = ?`).run(new Date(w.files.now.getTime() - 3_600_000).toISOString());
    expect(await sweep(w.env, w.files.now)).toEqual({ lost: 1, filesRemoved: 0, creditsReleased: 0 });
    expect((await jobOf(w, job.id)).error.code).toBe("runner_lost");
  });
});

describe("isolation", () => {
  it("another org's documents and jobs answer 404 and nothing runs", async () => {
    const w = await setup();
    const docA = await upload(w, "A's.pdf");
    const docB = await upload(w, "B's.pdf", undefined, B, BOB);
    const jobA = (await json(await create(w, { operation: "stats", documentIds: [docA.id] }))).data.job;
    expect((await create(w, { operation: "stats", documentIds: [docA.id] }, BOB, B)).status).toBe(404);
    expect((await create(w, { operation: "copies", documentIds: [docB.id, docA.id] }, BOB, B)).status).toBe(404);
    expect((await w.request("GET", `${B}/jobs/${jobA.id}`, { user: BOB })).status).toBe(404);
    expect((await w.request("GET", `${A}/jobs/${jobA.id}`, { user: BOB })).status).toBe(404);
    expect((await w.request("POST", `${B}/jobs/${jobA.id}/cancel`, { user: BOB })).status).toBe(404);
    expect((await w.request("GET", `${B}/jobs/${jobA.id}/files/stats.json`, { user: BOB })).status).toBe(404);
    expect(w.queued).toHaveLength(1);
  });
});

describe("documentName", () => {
  it("keeps the extension, numbers several outputs, and bounds the length", () => {
    expect(documentName({ operation: "echo" }, "Report.pdf", "result.pdf", 0, 1)).toBe("Report (echo).pdf");
    expect(documentName({ operation: "split" }, "Report.pdf", "part-2.pdf", 1, 3)).toBe("Report (split, 2 of 3).pdf");
    expect(documentName({ operation: "convert" }, "Notes", "out.txt", 0, 1)).toBe("Notes (convert).txt");
    expect(documentName({ operation: "echo" }, `${"x".repeat(300)}.pdf`, "r.pdf", 0, 1).length).toBeLessThanOrEqual(240);
  });
});
