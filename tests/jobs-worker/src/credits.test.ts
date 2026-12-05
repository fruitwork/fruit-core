import { PAGE_COUNT_HEADER } from "@fruit/contracts/files";
import { toPublic } from "@jobs-worker/ids";
import { sweep } from "@jobs-worker/cron";
import { createSqlExecutor } from "@saas/db/d1";
import { createCreditsRepository } from "@saas/db/credits";
import { fixturePdf, jobsWorld, SAMPLE, type JobsWorld } from "./harness.js";

// Credits for jobs (FC8) through jobs-worker's router and executor, on the sample app's prices
// (job 2, inputPage 1, copies 3): a job holds its price before it exists, is charged when it
// succeeds, gets everything back when it fails, is canceled or is lost; beyond the balance it is
// refused with 402 and never made; an app that prices nothing costs nothing.

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG = toPublic("org", ORG_A);
const A = `/v1/organizations/${ORG}`;
const ALICE = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

type Json = { data: Record<string, any>; error?: { code: string; message: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = async (res: Response) => (await res.json()) as Json;

async function setup(limits: Record<string, number | null> = {}, manifest = SAMPLE): Promise<JobsWorld> {
  const w = jobsWorld(limits, { register: false });
  await w.register(manifest);
  w.files.directory.add(ALICE, ORG_A, "owner");
  return w;
}
async function upload(w: JobsWorld, name: string, pages = 3) {
  const res = await w.files.request("POST", `${A}/documents?name=${encodeURIComponent(name)}`, { user: ALICE, body: fixturePdf(pages, name), headers: { "content-type": "application/pdf", [PAGE_COUNT_HEADER]: String(pages) } });
  expect(res.status).toBe(201);
  return (await json(res)).data.document as { id: string };
}
const create = (w: JobsWorld, body: Record<string, unknown>) => w.request("POST", `${A}/jobs`, { user: ALICE, json: { app: body.app ?? "sample", ...body } });
const credits = (w: JobsWorld) => createCreditsRepository(createSqlExecutor(w.env.PLATFORM_DB as never));
const balance = async (w: JobsWorld) => {
  const a = await credits(w).account(ORG);
  return a.ok ? { balance: a.value.balance, reserved: a.value.reserved } : null;
};
const kinds = async (w: JobsWorld) => {
  const e = await credits(w).entries(ORG, 50);
  return e.ok ? e.value.reverse().map((x) => [x.kind, x.amount]) : [];
};

describe("credits for jobs", () => {
  it("a job holds its price, then is charged it when it succeeds; the first job opens the month's grant", async () => {
    const w = await setup();
    const doc = await upload(w, "Priced.pdf", 3);
    expect(await balance(w)).toBeNull();
    const res = await create(w, { operation: "echo", documentIds: [doc.id] });
    expect(res.status).toBe(202);
    // 2 per job + 1 per input page (3), held while it waits.
    expect(await balance(w)).toEqual({ balance: 495, reserved: 5 });
    expect(await w.runQueued()).toEqual(["done"]);
    expect(await balance(w)).toEqual({ balance: 495, reserved: 0 });
    expect(await kinds(w)).toEqual([
      ["grant", 500],
      ["reserve", -5],
      ["settle", 0],
    ]);
    const u = await credits(w).usage(ORG, new Date(0), new Date(w.files.now.getTime() + 60_000));
    expect(u.ok && u.value.byApp).toEqual([{ key: "sample", credits: 5, jobs: 1 }]);
    expect(u.ok && u.value.byActor).toEqual([{ key: ALICE, credits: 5, jobs: 1 }]);
  });

  it("the plan's grant is the balance; a job beyond it is refused with 402 and never made", async () => {
    const w = await setup({ "credits.monthly_grant": 7 });
    const doc = await upload(w, "Dear.pdf", 3);
    // copies: 2 + 3 + 3 pages = 8 > 7.
    const res = await create(w, { operation: "copies", documentIds: [doc.id] });
    expect(res.status).toBe(402);
    const body = await json(res);
    expect(body.error?.code).toBe("insufficient_credits");
    expect(body.error?.message).toMatch(/needs up to 8 credits and the organization has 7/);
    expect(w.queued).toHaveLength(0);
    expect((await json(await w.request("GET", `${A}/jobs`, { user: ALICE }))).data.jobs).toEqual([]);
    expect(await balance(w)).toEqual({ balance: 7, reserved: 0 });
    // A cheaper one still fits.
    expect((await create(w, { operation: "echo", documentIds: [doc.id] })).status).toBe(202);
    expect(await balance(w)).toEqual({ balance: 2, reserved: 5 });
  });

  it("a plan with no credits refuses every priced job", async () => {
    const w = await setup({ "credits.monthly_grant": 0 });
    const doc = await upload(w, "Broke.pdf", 1);
    expect((await create(w, { operation: "echo", documentIds: [doc.id] })).status).toBe(402);
  });

  it("a failed job gets everything back", async () => {
    const w = await setup();
    const doc = await upload(w, "Fails.pdf", 2);
    expect((await create(w, { operation: "fail", documentIds: [doc.id] })).status).toBe(202);
    expect(await balance(w)).toEqual({ balance: 496, reserved: 4 });
    await w.runQueued();
    expect(await balance(w)).toEqual({ balance: 500, reserved: 0 });
    expect((await kinds(w)).at(-1)).toEqual(["release", 4]);
  });

  it("a canceled job gets everything back", async () => {
    const w = await setup();
    const doc = await upload(w, "Cancel.pdf", 1);
    const job = (await json(await create(w, { operation: "echo", documentIds: [doc.id] }))).data.job;
    expect(await balance(w)).toEqual({ balance: 497, reserved: 3 });
    expect((await w.request("POST", `${A}/jobs/${job.id}/cancel`, { user: ALICE })).status).toBe(200);
    expect(await balance(w)).toEqual({ balance: 500, reserved: 0 });
  });

  it("a job whose runner died, or credits held too long, go back in the sweep", async () => {
    const w = await setup();
    const doc = await upload(w, "Lost.pdf", 1);
    await create(w, { operation: "stats", documentIds: [doc.id] });
    w.files.db.prepare(`UPDATE jobs_jobs SET status = 'running', started_at = ?`).run(new Date(w.files.now.getTime() - 3_600_000).toISOString());
    expect(await sweep(w.env, w.files.now)).toEqual({ lost: 1, filesRemoved: 0, creditsReleased: 0 });
    expect(await balance(w)).toEqual({ balance: 500, reserved: 0 });

    await create(w, { operation: "stats", documentIds: [doc.id] });
    w.queued.splice(0);
    expect((await balance(w))?.reserved).toBe(3);
    expect(await sweep(w.env, new Date(w.files.now.getTime() + 3 * 3_600_000))).toMatchObject({ creditsReleased: 1 });
    expect(await balance(w)).toEqual({ balance: 500, reserved: 0 });
  });

  it("an app whose manifest prices nothing holds nothing and opens no account", async () => {
    const { prices: _prices, ...free } = SAMPLE; // eslint-disable-line @typescript-eslint/no-unused-vars
    const w = await setup({ "credits.monthly_grant": 0 }, free);
    const doc = await upload(w, "Free.pdf", 3);
    expect((await create(w, { operation: "echo", documentIds: [doc.id] })).status).toBe(202);
    expect(await w.runQueued()).toEqual(["done"]);
    expect(await balance(w)).toBeNull();
  });
});
