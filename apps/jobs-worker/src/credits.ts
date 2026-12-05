import {
  CREDITS_FREE_GRANT,
  CREDITS_GRANT_CEILING,
  CREDITS_GRANT_ENTITLEMENT,
  CREDITS_RESERVATION_TTL_MS,
  CREDITS_RESERVE_SECONDS,
  INSUFFICIENT_CREDITS,
  grantPeriod,
  jobCost,
} from "@fruit/contracts/credits";
import { createCreditsRepository, type CreditsRepository } from "@saas/db/credits";
import type { SqlExecutor } from "@saas/db/d1";
import type { Env } from "./env.js";
import { limitFor } from "./limits.js";

// Credits for jobs (FC8): a job holds its price before it is made, at the app manifest's prices
// (contracts/credits.ts) with the most runner time it may use; it settles by the time its runner
// took when it succeeds, and is released (everything back) when it fails, is canceled or never
// starts. A job the manifest prices at nothing holds nothing. The org's account is opened, and
// topped up to its plan's grant once a month, when it is first needed.

export type Hold = { ok: true; amount: number } | { ok: false; status: number; code: "insufficient_credits" | "internal_error"; message: string };

export interface JobCredits {
  hold(input: { orgPublic: string; jobPublic: string; appId: string; actor: string; prices: Record<string, number> | undefined; operation: string; inputPages: number; now: Date }): Promise<Hold>;
  /** The job succeeded: charge it for `seconds` of runner time. */
  settle(orgPublic: string, jobPublic: string, seconds: number, now: Date): Promise<void>;
  /** The job failed, was canceled or never started: everything back. */
  release(orgPublic: string, jobPublic: string, now: Date): Promise<void>;
}

const token = () => crypto.randomUUID();

/** The org's monthly grant, from its plan's entitlement; the free grant when billing has none. */
export function creditGrant(env: Env, orgPublic: string, requestId: string): Promise<number> {
  return limitFor(env, orgPublic, CREDITS_GRANT_ENTITLEMENT, CREDITS_FREE_GRANT, CREDITS_GRANT_CEILING, requestId);
}

export function jobCredits(executor: SqlExecutor, env: Env, requestId: string, repo: CreditsRepository = createCreditsRepository(executor)): JobCredits {
  return {
    async hold({ orgPublic, jobPublic, appId, actor, prices, operation, inputPages, now }) {
      const base = jobCost(prices, { operation, inputPages, runnerSeconds: 0 });
      const perSecond = jobCost(prices, { operation, inputPages, runnerSeconds: 1 }) - base;
      const amount = base + perSecond * CREDITS_RESERVE_SECONDS;
      if (amount === 0) return { ok: true, amount: 0 };
      const granted = await repo.applyGrant(orgPublic, await creditGrant(env, orgPublic, requestId), grantPeriod(now), `cre_${token()}`, now);
      if (!granted.ok) return { ok: false, status: 503, code: "internal_error", message: "Credits could not be checked; try again" };
      const held = await repo.reserve({ id: `crr_${token()}`, entryId: `cre_${token()}`, orgId: orgPublic, appId, actor, ref: jobPublic, amount, base, perSecond, now, expiresAt: new Date(now.getTime() + CREDITS_RESERVATION_TTL_MS) });
      if (held.ok) return { ok: true, amount };
      if (held.error.kind === "insufficient") {
        return {
          ok: false,
          status: 402,
          code: INSUFFICIENT_CREDITS,
          message: `This job needs up to ${amount} credits and the organization has ${held.error.balance}. Credits come back each month; an admin can buy more in Settings → Usage.`,
        };
      }
      return { ok: false, status: 503, code: "internal_error", message: "Credits could not be checked; try again" };
    },
    async settle(orgPublic, jobPublic, seconds, now) {
      const r = await repo.settle({ orgId: orgPublic, ref: jobPublic, seconds, entryId: `cre_${token()}`, token: token(), now });
      if (!r.ok && r.error.kind === "internal") console.error(JSON.stringify({ level: "error", msg: "credits settle failed", requestId }));
    },
    async release(orgPublic, jobPublic, now) {
      const r = await repo.release({ orgId: orgPublic, ref: jobPublic, entryId: `cre_${token()}`, token: token(), now });
      if (!r.ok && r.error.kind === "internal") console.error(JSON.stringify({ level: "error", msg: "credits release failed", requestId }));
    },
  };
}
