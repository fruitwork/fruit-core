import { CREDITS_FREE_GRANT, CREDITS_GRANT_CEILING, CREDITS_GRANT_ENTITLEMENT, INSUFFICIENT_CREDITS, grantPeriod } from "@fruit/contracts/credits";
import type { SqlExecutor } from "@saas/db/d1";
import { createCreditsRepository } from "@saas/db/credits";
import type { Env } from "./env.js";
import { dailyLimit } from "./quota.js";

// Credits for AI (FC8): Pagewell's daily AI quotas map onto credits. A question, a space summary
// and an assistant step each cost AI_COSTS credits: held before the model is called (so an org
// out of credits gets 402 and no answer), charged when the answer is given, back when it is not.
// An answer cut off mid-stream leaves its hold to housekeeping (released at expiry). The daily
// quotas stay as a ceiling on top. Usage lists this spending under the app `ai`.

export const AI_COSTS = { ask: 1, summary: 1, agentStep: 1 } as const;
export const AI_CREDITS_APP = "ai";
const HOLD_MS = 10 * 60_000;

export type AiHold =
  | { ok: true; settle(): Promise<void>; release(): Promise<void> }
  | { ok: false; status: number; code: string; message: string };

export async function holdAiCredits(env: Env, executor: SqlExecutor, orgPublic: string, actor: string | null, cost: number, requestId: string, now: Date): Promise<AiHold> {
  const repo = createCreditsRepository(executor);
  const grant = (await dailyLimit(env, orgPublic, requestId, CREDITS_GRANT_ENTITLEMENT, CREDITS_FREE_GRANT)) ?? CREDITS_GRANT_CEILING;
  const unavailable = { ok: false as const, status: 503, code: "internal_error", message: "Credits could not be checked; try again" };
  const granted = await repo.applyGrant(orgPublic, Math.min(grant, CREDITS_GRANT_CEILING), grantPeriod(now), `cre_${crypto.randomUUID()}`, now);
  if (!granted.ok) return unavailable;
  const ref = `ai_${crypto.randomUUID().replace(/-/g, "")}`;
  const held = await repo.reserve({ id: `crr_${crypto.randomUUID()}`, entryId: `cre_${crypto.randomUUID()}`, orgId: orgPublic, appId: AI_CREDITS_APP, actor, ref, amount: cost, now, expiresAt: new Date(now.getTime() + HOLD_MS) });
  if (!held.ok) {
    if (held.error.kind === "insufficient") {
      return { ok: false, status: 402, code: INSUFFICIENT_CREDITS, message: `This organization is out of credits (the assistant needs ${cost}). Credits come back each month; an admin can buy more in Usage.` };
    }
    return unavailable;
  }
  const close = { orgId: orgPublic, ref };
  const log = (what: string) => (r: { ok: boolean }) => {
    if (!r.ok) console.warn(JSON.stringify({ level: "warn", msg: `ai credits ${what} failed`, requestId }));
  };
  return {
    ok: true,
    settle: async () => log("settle")(await repo.settle({ ...close, charged: cost, entryId: `cre_${crypto.randomUUID()}`, token: crypto.randomUUID(), now: new Date() })),
    release: async () => log("release")(await repo.release({ ...close, entryId: `cre_${crypto.randomUUID()}`, token: crypto.randomUUID(), now: new Date() })),
  };
}
