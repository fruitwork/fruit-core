import type { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { createSqlExecutor } from "@saas/db/d1";
import { createCreditsRepository, type CreditsRepository } from "@saas/db/credits";
import { manifest } from "@saas/db";
import { d1Over, migratedDatabase, MIGRATIONS_ROOT } from "./sqlite-harness.js";

// Credits (FC8) on a REAL SQLite engine: the monthly grant, reservations that never overspend,
// settlement that charges at most what was held and gives back the rest, release on failure,
// one reservation per job, usage by app and member, and other orgs untouched.

const A = "org_" + "a".repeat(32);
const B = "org_" + "b".repeat(32);
const T0 = new Date("2026-12-05T10:00:00.000Z");
const later = (m: number) => new Date(T0.getTime() + m * 60_000);
let seq = 0;
const id = (p: string) => `${p}_${++seq}`;

let db: DatabaseSync;
let repo: CreditsRepository;
beforeEach(() => {
  db = migratedDatabase();
  repo = createCreditsRepository(createSqlExecutor(d1Over(db)));
});
afterEach(() => db.close());

const ok = <T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
// A clock that moves a second per call, so the ledger's order is the order of the calls.
let tick = 0;
const clock = () => new Date(T0.getTime() + ++tick * 1000);
const reserve = (ref: string, amount: number, org = A, appId = "sample", actor = "usr_1") =>
  repo.reserve({ id: id("crr"), entryId: id("cre"), orgId: org, appId, actor, ref, amount, now: clock(), expiresAt: later(120) });
const close = (ref: string, org = A) => ({ orgId: org, ref, entryId: id("cre"), token: id("tok"), now: clock() });

describe("migration 311_metering_credits", () => {
  it("is in the manifest under metering, with the on-disk checksum", () => {
    const entry = manifest.migrations.find((m) => m.id === "311_metering_credits");
    expect(entry?.context).toBe("metering");
    expect(entry?.checksum).toBe(createHash("sha256").update(readFileSync(resolve(MIGRATIONS_ROOT, "311_metering_credits/up.sql"), "utf8")).digest("hex"));
  });
});

describe("the monthly grant", () => {
  it("opens the account and tops it up to the grant once a month", async () => {
    expect(await repo.account(A)).toMatchObject({ ok: false, error: { kind: "not_found" } });
    expect(ok(await repo.applyGrant(A, 500, "2026-12", id("cre"), T0))).toEqual({ balance: 500, granted: 500 });
    // Again in the same month: nothing.
    expect(ok(await repo.applyGrant(A, 500, "2026-12", id("cre"), T0))).toEqual({ balance: 500, granted: 0 });
    ok(await reserve("job_1", 200));
    ok(await repo.settle({ ...close("job_1"), charged: 200 }));
    // Next month: back up to the grant, for the difference only.
    expect(ok(await repo.applyGrant(A, 500, "2027-01", id("cre"), later(60 * 24 * 30)))).toEqual({ balance: 500, granted: 200 });
    expect(ok(await repo.account(A))).toMatchObject({ balance: 500, planGrant: 500, grantPeriod: "2027-01", reserved: 0 });
  });

  it("never takes away a balance above the grant (purchases stay)", async () => {
    ok(await repo.applyGrant(A, 500, "2026-12", id("cre"), T0));
    db.prepare(`UPDATE metering_credit_accounts SET balance = 900 WHERE org_id = ?`).run(A);
    expect(ok(await repo.applyGrant(A, 500, "2027-01", id("cre"), T0))).toEqual({ balance: 900, granted: 0 });
    expect(ok(await repo.account(A)).grantPeriod).toBe("2027-01");
  });
});

describe("reservations", () => {
  beforeEach(async () => {
    ok(await repo.applyGrant(A, 100, "2026-12", id("cre"), T0));
    ok(await repo.applyGrant(B, 100, "2026-12", id("cre"), T0));
  });

  it("hold credits; beyond the balance is refused and nothing changes", async () => {
    expect(ok(await reserve("job_1", 60))).toEqual({ balance: 40 });
    expect(await reserve("job_2", 41)).toEqual({ ok: false, error: { kind: "insufficient", balance: 40 } });
    expect(ok(await repo.account(A))).toMatchObject({ balance: 40, reserved: 60 });
    expect(ok(await reserve("job_3", 40))).toEqual({ balance: 0 });
    expect((await reserve("job_4", 1)).ok).toBe(false);
    // Another org's balance is its own.
    expect(ok(await repo.account(B)).balance).toBe(100);
  });

  it("one per job: a second for the same ref is a conflict and holds nothing", async () => {
    ok(await reserve("job_1", 10));
    expect(await reserve("job_1", 10)).toEqual({ ok: false, error: { kind: "conflict" } });
    expect(ok(await repo.account(A)).balance).toBe(90);
    // The same ref in another org is another job.
    ok(await reserve("job_1", 10, B));
  });

  it("an org with no account cannot reserve", async () => {
    expect(await reserve("job_1", 1, "org_" + "c".repeat(32))).toEqual({ ok: false, error: { kind: "insufficient", balance: 0 } });
  });

  it("settle charges what was used, at most what was held, and gives back the rest", async () => {
    ok(await reserve("job_1", 50));
    expect(ok(await repo.settle({ ...close("job_1"), charged: 12 }))).toEqual({ charged: 12, refunded: 38 });
    expect(ok(await repo.account(A))).toMatchObject({ balance: 88, reserved: 0 });
    ok(await reserve("job_2", 10));
    expect(ok(await repo.settle({ ...close("job_2"), charged: 999 }))).toEqual({ charged: 10, refunded: 0 });
    expect(ok(await repo.account(A)).balance).toBe(78);
  });

  it("settling by time uses the reservation's own prices", async () => {
    ok(await repo.reserve({ id: id("crr"), entryId: id("cre"), orgId: A, appId: "sample", actor: "usr_1", ref: "job_t", amount: 35, base: 5, perSecond: 1, now: clock(), expiresAt: later(120) }));
    expect(ok(await repo.settle({ ...close("job_t"), seconds: 6.2 }))).toEqual({ charged: 12, refunded: 23 });
    ok(await repo.reserve({ id: id("crr"), entryId: id("cre"), orgId: A, appId: "sample", actor: "usr_1", ref: "job_u", amount: 35, base: 5, perSecond: 1, now: clock(), expiresAt: later(120) }));
    expect(ok(await repo.settle({ ...close("job_u"), seconds: 500 }))).toEqual({ charged: 35, refunded: 0 });
  });

  it("release gives everything back (refund on failure)", async () => {
    ok(await reserve("job_1", 70));
    expect(ok(await repo.release(close("job_1")))).toEqual({ refunded: 70 });
    expect(ok(await repo.account(A))).toMatchObject({ balance: 100, reserved: 0 });
  });

  it("closes once: a second settle or release, or another org's, finds nothing", async () => {
    ok(await reserve("job_1", 30));
    expect(await repo.settle({ ...close("job_1", B), charged: 1 })).toEqual({ ok: false, error: { kind: "not_found" } });
    ok(await repo.settle({ ...close("job_1"), charged: 5 }));
    expect(await repo.release(close("job_1"))).toEqual({ ok: false, error: { kind: "not_found" } });
    expect(await repo.settle({ ...close("job_1"), charged: 5 })).toEqual({ ok: false, error: { kind: "not_found" } });
    expect(ok(await repo.account(A)).balance).toBe(95);
  });

  it("the ledger records every change with the balance after it", async () => {
    ok(await reserve("job_1", 30));
    ok(await repo.settle({ ...close("job_1"), charged: 20 }));
    ok(await reserve("job_2", 5));
    ok(await repo.release(close("job_2")));
    const entries = ok(await repo.entries(A, 10)).reverse();
    expect(entries.map((e) => [e.kind, e.amount, e.balanceAfter])).toEqual([
      ["grant", 100, 100],
      ["reserve", -30, 70],
      ["settle", 10, 80],
      ["reserve", -5, 75],
      ["release", 5, 80],
    ]);
    expect(entries[1]).toMatchObject({ appId: "sample", actor: "usr_1", ref: "job_1" });
    expect(ok(await repo.entries(B, 10))).toHaveLength(1);
  });

  it("housekeeping finds open reservations past their expiry", async () => {
    ok(await reserve("job_1", 10));
    ok(await reserve("job_2", 10));
    ok(await repo.settle({ ...close("job_2"), charged: 1 }));
    expect(ok(await repo.expired(later(119), 10))).toEqual([]);
    expect(ok(await repo.expired(later(120), 10))).toEqual([{ orgId: A, ref: "job_1" }]);
  });

  it("usage: what settled work was charged, by app and by member, in the period", async () => {
    ok(await reserve("job_1", 30, A, "sample", "usr_1"));
    ok(await reserve("job_2", 30, A, "pdf", "usr_2"));
    ok(await reserve("job_3", 30, A, "pdf", "usr_1"));
    ok(await repo.settle({ ...close("job_1"), charged: 4 }));
    ok(await repo.settle({ ...close("job_2"), charged: 7 }));
    ok(await repo.release(close("job_3")));
    const u = ok(await repo.usage(A, T0, later(60)));
    expect(u.byApp).toEqual([
      { key: "pdf", credits: 7, jobs: 1 },
      { key: "sample", credits: 4, jobs: 1 },
    ]);
    expect(u.byActor).toEqual([
      { key: "usr_2", credits: 7, jobs: 1 },
      { key: "usr_1", credits: 4, jobs: 1 },
    ]);
    expect(ok(await repo.usage(A, later(60), later(120))).byApp).toEqual([]);
  });
});
