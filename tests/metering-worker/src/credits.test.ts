import { route } from "@metering-worker/router";
import type { Env } from "@metering-worker/env";
import { createSqlExecutor } from "@saas/db/d1";
import { createCreditsRepository } from "@saas/db/credits";
import type { DatabaseSync } from "node:sqlite";
import { d1Over, migratedDatabase } from "../../db/src/sqlite-harness.js";

// Credits read routes (FC8) on a real SQLite engine: the balance (opening the account and the
// month's grant from the plan, or the free grant), recent changes, and the month's usage by app
// and, for those who manage metering, by member. Others see their own spending only; outsiders 404.

const ORG = "org_11111111111111111111111111111111";
const ADMIN = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const VIEWER = "usr_cccccccccccccccccccccccccccccccc";
const OUTSIDER = "usr_99999999999999999999999999999999";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fetcher = (fn: (url: string, body: any) => Response) => // eslint-disable-line @typescript-eslint/no-explicit-any
  ({ fetch: async (input: string | Request, init?: RequestInit) => fn(typeof input === "string" ? input : input.url, JSON.parse(String(init?.body ?? "null"))) }) as unknown as Fetcher;

let db: DatabaseSync;
let billingCalls: Array<{ caller: string | null; key: string }>;
function env(grant: number | null | "none" = "none"): Env {
  return {
    ENVIRONMENT: "test",
    PLATFORM_DB: d1Over(db) as never,
    MEMBERSHIP_WORKER: fetcher(() => json({ data: { memberships: [] } })),
    POLICY_WORKER: fetcher((_url, body) => {
      const who = body.subject.id as string;
      const allow = who === ADMIN || (who === VIEWER && body.action === "organization.metering.read");
      return json({ data: { allow, reason: allow ? "role" : "denied", policyVersion: 1 } });
    }),
    ...(grant === "none"
      ? {}
      : {
          BILLING_WORKER: {
            fetch: async (_input: string, init?: RequestInit) => {
              billingCalls.push({ caller: new Headers(init?.headers).get("x-internal-caller"), key: JSON.parse(String(init?.body)).entitlementKey });
              return json({ data: { allowed: true, valueType: "quantity", limitValue: grant } });
            },
          } as unknown as Fetcher,
        }),
  } as Env;
}
const get = (e: Env, path: string, user = ADMIN) =>
  route(new Request(`https://metering${path}`, { headers: { "x-actor-subject-id": user, "x-actor-subject-type": "user" } }), e);
const data = async (res: Response) => ((await res.json()) as { data: any }).data; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(() => {
  db = migratedDatabase();
  billingCalls = [];
});
afterEach(() => db.close());

async function spend(ref: string, actor: string, appId: string, charged: number, held = 20) {
  const repo = createCreditsRepository(createSqlExecutor(d1Over(db) as never));
  const now = new Date();
  const r = await repo.reserve({ id: `crr_${ref}`, entryId: `cre_r_${ref}`, orgId: ORG, appId, actor, ref, amount: held, now, expiresAt: new Date(now.getTime() + 3_600_000) });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  await repo.settle({ orgId: ORG, ref, charged, entryId: `cre_s_${ref}`, token: `t_${ref}`, now });
}

describe("GET /credits", () => {
  it("opens the account with the plan's grant, asked of billing as metering-worker", async () => {
    const e = env(5000);
    const res = await get(e, `/v1/organizations/${ORG}/credits`);
    expect(res.status).toBe(200);
    const d = await data(res);
    expect(d).toMatchObject({ balance: 5000, reserved: 0, grant: { amount: 5000, period: new Date().toISOString().slice(0, 7) } });
    expect(d.recent.map((x: { kind: string; amount: number }) => [x.kind, x.amount])).toEqual([["grant", 5000]]);
    expect(billingCalls).toEqual([{ caller: "metering-worker", key: "credits.monthly_grant" }]);
    // Read again: no second grant.
    expect((await data(await get(e, `/v1/organizations/${ORG}/credits`))).recent).toHaveLength(1);
  });

  it("the free grant when billing is not bound", async () => {
    expect((await data(await get(env(), `/v1/organizations/${ORG}/credits`))).balance).toBe(500);
  });

  it("an admin sees who spent; a viewer sees only their own; an outsider gets 404", async () => {
    const e = env();
    await get(e, `/v1/organizations/${ORG}/credits`);
    await spend("job_a", ADMIN, "sample", 4);
    await spend("job_v", VIEWER, "pdf", 6);
    const admin = (await data(await get(e, `/v1/organizations/${ORG}/credits`))).recent;
    expect(admin.filter((x: { actor: string | null }) => x.actor).map((x: { actor: string }) => x.actor)).toEqual([VIEWER, VIEWER, ADMIN, ADMIN]);
    const viewer = (await data(await get(e, `/v1/organizations/${ORG}/credits`, VIEWER))).recent;
    expect(viewer.map((x: { actor: string | null; ref: string | null }) => [x.actor, x.ref])).toEqual([
      [VIEWER, "job_v"],
      [VIEWER, "job_v"],
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect((await get(e, `/v1/organizations/${ORG}/credits`, OUTSIDER)).status).toBe(404);
  });

  it("refuses other methods and a malformed org", async () => {
    const e = env();
    expect((await route(new Request(`https://metering/v1/organizations/${ORG}/credits`, { method: "POST", headers: { "x-actor-subject-id": ADMIN, "x-actor-subject-type": "user" } }), e)).status).toBe(405);
    expect((await get(e, `/v1/organizations/org_nope/credits`)).status).toBe(404);
  });
});

describe("GET /credits/usage", () => {
  it("what settled work was charged this month, by app and (for an admin) by member", async () => {
    const e = env();
    await get(e, `/v1/organizations/${ORG}/credits`);
    await spend("job_1", ADMIN, "sample", 4);
    await spend("job_2", VIEWER, "pdf", 6);
    await spend("job_3", VIEWER, "pdf", 1);
    const admin = await data(await get(e, `/v1/organizations/${ORG}/credits/usage`));
    expect(admin).toEqual({
      period: new Date().toISOString().slice(0, 7),
      total: 11,
      byApp: [
        { appId: "pdf", credits: 7, jobs: 2 },
        { appId: "sample", credits: 4, jobs: 1 },
      ],
      byMember: [
        { actor: VIEWER, credits: 7, jobs: 2 },
        { actor: ADMIN, credits: 4, jobs: 1 },
      ],
    });
    const viewer = await data(await get(e, `/v1/organizations/${ORG}/credits/usage`, VIEWER));
    expect(viewer.byMember).toEqual([]);
    expect(viewer.total).toBe(11);
  });

  it("another month is its own; a bad period is refused", async () => {
    const e = env();
    await get(e, `/v1/organizations/${ORG}/credits`);
    await spend("job_1", ADMIN, "sample", 4);
    expect(await data(await get(e, `/v1/organizations/${ORG}/credits/usage?period=2020-01`))).toEqual({ period: "2020-01", total: 0, byApp: [], byMember: [] });
    expect((await get(e, `/v1/organizations/${ORG}/credits/usage?period=2020-13`)).status).toBe(400);
    expect((await get(e, `/v1/organizations/${ORG}/credits/usage`, OUTSIDER)).status).toBe(404);
  });
});
