import { executeBatch, type SqlExecutor, type SqlRow } from "../d1/executor.js";

// Credits (FC8): one balance per organization (its public id, org_…), an append-only ledger of
// every change, and reservations that hold credits for one piece of work. Every change to a
// balance is ONE D1 batch (atomic, and D1 runs batches one at a time), so a balance never goes
// below zero and two jobs never spend the same credits. A batch's later statements apply only
// when its first one did: they check for the reservation it inserted, or for the random token
// it stamped on the reservation it closed.

export type CreditsError = { kind: "insufficient"; balance: number } | { kind: "conflict" } | { kind: "not_found" } | { kind: "internal"; message: string };
export type CreditsResult<T> = { ok: true; value: T } | { ok: false; error: CreditsError };

export interface CreditAccount {
  orgId: string;
  balance: number;
  planGrant: number;
  grantPeriod: string | null;
  /** Held by open reservations. */
  reserved: number;
}

export interface CreditEntry {
  id: string;
  orgId: string;
  kind: "grant" | "topup" | "reserve" | "settle" | "release" | "refund" | "adjust";
  amount: number;
  balanceAfter: number;
  appId: string | null;
  actor: string | null;
  ref: string | null;
  reservationId: string | null;
  createdAt: Date;
}

export interface ReserveInput {
  id: string;
  entryId: string;
  orgId: string;
  appId: string;
  actor: string | null;
  /** What it is for (job_…): one reservation per ref and org. */
  ref: string;
  amount: number;
  /** For settling by time: base + perSecond × seconds (capped at amount). */
  base?: number;
  perSecond?: number;
  now: Date;
  expiresAt: Date;
}

export interface CloseInput {
  orgId: string;
  ref: string;
  entryId: string;
  /** A random token for this call. */
  token: string;
  now: Date;
}

export interface UsageRow {
  key: string;
  credits: number;
  jobs: number;
}

export interface CreditsRepository {
  /** The account, or not_found before its first grant. */
  account(orgId: string): Promise<CreditsResult<CreditAccount>>;
  /**
   * Make the account if it is new, and once per period top its balance up to `grant` (a grant
   * entry for the difference; a balance already above it keeps what it has).
   */
  applyGrant(orgId: string, grant: number, period: string, entryId: string, now: Date): Promise<CreditsResult<{ balance: number; granted: number }>>;
  /** Hold `amount` (> 0). insufficient when the balance is lower; conflict when the ref already has one. */
  reserve(input: ReserveInput): Promise<CreditsResult<{ balance: number }>>;
  /**
   * Close an open reservation charging `charged`, or `base + perSecond × seconds` (its own prices)
   * when `seconds` is given instead; at most what it held. The rest goes back.
   */
  settle(input: CloseInput & ({ charged: number } | { seconds: number })): Promise<CreditsResult<{ charged: number; refunded: number }>>;
  /** Close an open reservation charging nothing: everything goes back. */
  release(input: CloseInput): Promise<CreditsResult<{ refunded: number }>>;
  /** Open reservations past their expiry, across orgs (housekeeping releases them). */
  expired(now: Date, limit: number): Promise<CreditsResult<Array<{ orgId: string; ref: string }>>>;
  /** The latest entries, newest first. */
  entries(orgId: string, limit: number): Promise<CreditsResult<CreditEntry[]>>;
  /** What settled work was charged in [from, to), by app and by actor. */
  usage(orgId: string, from: Date, to: Date): Promise<CreditsResult<{ byApp: UsageRow[]; byActor: UsageRow[] }>>;
}

const internal = (e: unknown): CreditsResult<never> => ({ ok: false, error: { kind: "internal", message: e instanceof Error ? e.message : String(e) } });
const num = (v: unknown) => Number(v ?? 0);
const iso = (d: Date) => d.toISOString();

function toEntry(r: SqlRow): CreditEntry {
  return {
    id: String(r.id),
    orgId: String(r.org_id),
    kind: r.kind as CreditEntry["kind"],
    amount: num(r.amount),
    balanceAfter: num(r.balance_after),
    appId: (r.app_id as string | null) ?? null,
    actor: (r.actor as string | null) ?? null,
    ref: (r.ref as string | null) ?? null,
    reservationId: (r.reservation_id as string | null) ?? null,
    createdAt: new Date(String(r.created_at)),
  };
}

export function createCreditsRepository(executor: SqlExecutor): CreditsRepository {
  async function close(input: CloseInput, state: "settled" | "released", charged: number | null, seconds: number): Promise<CreditsResult<{ charged: number; refunded: number }>> {
    try {
      const now = iso(input.now);
      const results = await executeBatch(executor, [
        {
          text: `UPDATE metering_credit_reservations
                 SET state = $1, charged = MIN(CASE WHEN $2 < 0 THEN base + per_second * $7 ELSE $2 END, amount), closed_by = $3, closed_at = $4
                 WHERE org_id = $5 AND ref = $6 AND state = 'open'`,
          params: [state, charged === null ? -1 : Math.max(0, Math.floor(charged)), input.token, now, input.orgId, input.ref, Math.max(0, Math.ceil(seconds))],
        },
        {
          text: `UPDATE metering_credit_accounts
                 SET balance = balance + (SELECT amount - charged FROM metering_credit_reservations WHERE closed_by = $1), updated_at = $2
                 WHERE org_id = $3 AND EXISTS (SELECT 1 FROM metering_credit_reservations WHERE closed_by = $1)`,
          params: [input.token, now, input.orgId],
        },
        {
          text: `INSERT INTO metering_credit_entries (id, org_id, kind, amount, balance_after, app_id, actor, ref, reservation_id, created_at)
                 SELECT $1, r.org_id, $2, r.amount - r.charged, a.balance, r.app_id, r.actor, r.ref, r.id, $3
                 FROM metering_credit_reservations r JOIN metering_credit_accounts a ON a.org_id = r.org_id
                 WHERE r.closed_by = $4`,
          params: [input.entryId, state === "settled" ? "settle" : "release", now, input.token],
        },
        { text: `SELECT amount, charged FROM metering_credit_reservations WHERE closed_by = $1`, params: [input.token] },
      ]);
      const row = results[3]?.rows[0];
      if (!row) return { ok: false, error: { kind: "not_found" } };
      return { ok: true, value: { charged: num(row.charged), refunded: num(row.amount) - num(row.charged) } };
    } catch (e) {
      return internal(e);
    }
  }

  return {
    async account(orgId) {
      try {
        const { rows } = await executor.execute(
          `SELECT a.org_id, a.balance, a.plan_grant, a.grant_period,
                  (SELECT COALESCE(SUM(amount), 0) FROM metering_credit_reservations WHERE org_id = $1 AND state = 'open') AS reserved
           FROM metering_credit_accounts a WHERE a.org_id = $1`,
          [orgId],
        );
        const r = rows[0];
        if (!r) return { ok: false, error: { kind: "not_found" } };
        return { ok: true, value: { orgId, balance: num(r.balance), planGrant: num(r.plan_grant), grantPeriod: (r.grant_period as string | null) ?? null, reserved: num(r.reserved) } };
      } catch (e) {
        return internal(e);
      }
    },

    async applyGrant(orgId, grant, period, entryId, now) {
      try {
        const g = Math.max(0, Math.floor(grant));
        const t = iso(now);
        const results = await executeBatch(executor, [
          {
            text: `INSERT INTO metering_credit_accounts (org_id, balance, plan_grant, grant_period, updated_at) VALUES ($1, 0, $2, NULL, $3)
                   ON CONFLICT (org_id) DO NOTHING`,
            params: [orgId, g, t],
          },
          {
            text: `INSERT INTO metering_credit_entries (id, org_id, kind, amount, balance_after, app_id, actor, ref, reservation_id, created_at)
                   SELECT $1, org_id, 'grant', $2 - balance, $2, NULL, NULL, $3, NULL, $4
                   FROM metering_credit_accounts WHERE org_id = $5 AND (grant_period IS NULL OR grant_period <> $3) AND balance < $2`,
            params: [entryId, g, period, t, orgId],
          },
          {
            text: `UPDATE metering_credit_accounts SET balance = MAX(balance, $1), plan_grant = $1, grant_period = $2, updated_at = $3
                   WHERE org_id = $4 AND (grant_period IS NULL OR grant_period <> $2)`,
            params: [g, period, t, orgId],
          },
          { text: `SELECT balance FROM metering_credit_accounts WHERE org_id = $1`, params: [orgId] },
          { text: `SELECT amount FROM metering_credit_entries WHERE id = $1`, params: [entryId] },
        ]);
        return { ok: true, value: { balance: num(results[3]?.rows[0]?.balance), granted: num(results[4]?.rows[0]?.amount) } };
      } catch (e) {
        return internal(e);
      }
    },

    async reserve(input) {
      if (!(Number.isInteger(input.amount) && input.amount > 0)) return { ok: false, error: { kind: "internal", message: "a reservation holds a positive whole amount" } };
      try {
        const now = iso(input.now);
        const results = await executeBatch(executor, [
          {
            text: `INSERT INTO metering_credit_reservations (id, org_id, app_id, actor, ref, amount, base, per_second, state, expires_at, created_at)
                   SELECT $1, org_id, $2, $3, $4, $5, $9, $10, 'open', $6, $7 FROM metering_credit_accounts
                   WHERE org_id = $8 AND balance >= $5
                     AND NOT EXISTS (SELECT 1 FROM metering_credit_reservations WHERE org_id = $8 AND ref = $4)`,
            params: [input.id, input.appId, input.actor, input.ref, input.amount, iso(input.expiresAt), now, input.orgId, Math.max(0, Math.floor(input.base ?? input.amount)), Math.max(0, Math.floor(input.perSecond ?? 0))],
          },
          {
            text: `UPDATE metering_credit_accounts SET balance = balance - $1, updated_at = $2
                   WHERE org_id = $3 AND EXISTS (SELECT 1 FROM metering_credit_reservations WHERE id = $4)`,
            params: [input.amount, now, input.orgId, input.id],
          },
          {
            text: `INSERT INTO metering_credit_entries (id, org_id, kind, amount, balance_after, app_id, actor, ref, reservation_id, created_at)
                   SELECT $1, a.org_id, 'reserve', -r.amount, a.balance, r.app_id, r.actor, r.ref, r.id, $2
                   FROM metering_credit_reservations r JOIN metering_credit_accounts a ON a.org_id = r.org_id WHERE r.id = $3`,
            params: [input.entryId, now, input.id],
          },
          {
            text: `SELECT (SELECT COUNT(*) FROM metering_credit_reservations WHERE id = $1) AS made,
                          (SELECT COUNT(*) FROM metering_credit_reservations WHERE org_id = $2 AND ref = $3) AS refs,
                          (SELECT balance FROM metering_credit_accounts WHERE org_id = $2) AS balance`,
            params: [input.id, input.orgId, input.ref],
          },
        ]);
        const r = results[3]?.rows[0] ?? {};
        if (num(r.made) === 1) return { ok: true, value: { balance: num(r.balance) } };
        if (num(r.refs) > 0) return { ok: false, error: { kind: "conflict" } };
        return { ok: false, error: { kind: "insufficient", balance: num(r.balance) } };
      } catch (e) {
        return internal(e);
      }
    },

    settle(input) {
      return "seconds" in input ? close(input, "settled", null, input.seconds) : close(input, "settled", input.charged, 0);
    },

    async release(input) {
      const r = await close(input, "released", 0, 0);
      return r.ok ? { ok: true, value: { refunded: r.value.refunded } } : r;
    },

    async expired(now, limit) {
      try {
        const { rows } = await executor.execute(
          `SELECT org_id, ref FROM metering_credit_reservations WHERE state = 'open' AND expires_at <= $1 ORDER BY expires_at LIMIT $2`,
          [iso(now), limit],
        );
        return { ok: true, value: rows.map((r) => ({ orgId: String(r.org_id), ref: String(r.ref) })) };
      } catch (e) {
        return internal(e);
      }
    },

    async entries(orgId, limit) {
      try {
        const { rows } = await executor.execute(`SELECT * FROM metering_credit_entries WHERE org_id = $1 ORDER BY created_at DESC, rowid DESC LIMIT $2`, [orgId, limit]);
        return { ok: true, value: rows.map(toEntry) };
      } catch (e) {
        return internal(e);
      }
    },

    async usage(orgId, from, to) {
      try {
        const by = async (column: "app_id" | "actor") =>
          (
            await executor.execute(
              `SELECT COALESCE(${column}, '') AS k, COALESCE(SUM(charged), 0) AS credits, COUNT(*) AS jobs
               FROM metering_credit_reservations
               WHERE org_id = $1 AND state = 'settled' AND closed_at >= $2 AND closed_at < $3
               GROUP BY k ORDER BY credits DESC, k`,
              [orgId, iso(from), iso(to)],
            )
          ).rows.map((r) => ({ key: String(r.k), credits: num(r.credits), jobs: num(r.jobs) }));
        const [byApp, byActor] = await Promise.all([by("app_id"), by("actor")]);
        return { ok: true, value: { byApp, byActor } };
      } catch (e) {
        return internal(e);
      }
    },
  };
}
