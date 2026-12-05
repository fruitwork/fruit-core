import type { Env } from "../env.js";
import type { ActorContext } from "../router.js";
import type { PolicyResource } from "@fruit/contracts/policy";
import {
  CREDITS_FREE_GRANT,
  CREDITS_GRANT_CEILING,
  CREDITS_GRANT_ENTITLEMENT,
  grantPeriod,
  type PublicCreditEntry,
  type PublicCredits,
  type PublicCreditUsage,
} from "@fruit/contracts/credits";
import type { CheckBillingEntitlementResponse } from "@fruit/contracts/billing";
import { createSqlExecutor } from "@saas/db/d1";
import { createCreditsRepository, type CreditEntry } from "@saas/db/credits";
import { fetchAuthorizationContext } from "../membership-client.js";
import { authorizeViaPolicy } from "../policy-client.js";
import { errorResponse, successResponse, validationError } from "../http.js";

// Credits (FC8), read side: the org's balance with its recent changes, and what its work was
// charged in a month by app and (for admins) by member. Any member may read the balance; who
// spent what is for those who may manage metering. Reading opens the account and applies the
// month's grant, as the first job would, so the balance shown is the one a job will meet.

const RECENT = 20;
const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The org's monthly grant from its plan; the free grant when billing has none. */
async function planGrant(env: Env, orgPublic: string, requestId: string): Promise<number> {
  if (!env.BILLING_WORKER) return CREDITS_FREE_GRANT;
  try {
    const res = await env.BILLING_WORKER.fetch("http://billing-worker/v1/internal/billing/entitlements/check", {
      method: "POST",
      headers: { "content-type": "application/json", "x-request-id": requestId, "x-internal-caller": "metering-worker" },
      body: JSON.stringify({ orgId: orgPublic, entitlementKey: CREDITS_GRANT_ENTITLEMENT }),
    });
    if (!res.ok) return CREDITS_FREE_GRANT;
    const d = ((await res.json()) as { data?: CheckBillingEntitlementResponse }).data;
    if (!d || typeof d.allowed !== "boolean") return CREDITS_FREE_GRANT;
    if (!d.allowed) return d.reason === "disabled" ? 0 : CREDITS_FREE_GRANT;
    if (d.valueType !== "quantity") return CREDITS_FREE_GRANT;
    if (d.limitValue === null) return CREDITS_GRANT_CEILING;
    return Number.isFinite(d.limitValue) && d.limitValue >= 0 ? Math.min(d.limitValue, CREDITS_GRANT_CEILING) : CREDITS_FREE_GRANT;
  } catch {
    return CREDITS_FREE_GRANT;
  }
}

/** May the actor read credits, and see who spent them? null: neither (answer 404). */
async function access(env: Env, actor: ActorContext, orgId: string, requestId: string): Promise<{ manage: boolean } | null> {
  const ctx = await fetchAuthorizationContext(env.MEMBERSHIP_WORKER!, actor.subjectId, actor.subjectType, orgId, requestId);
  if (!ctx.ok) return null;
  const resource: PolicyResource = { kind: "organization", orgId };
  const can = (action: string) => authorizeViaPolicy(env.POLICY_WORKER!, actor.subjectId, actor.subjectType, action, resource, ctx.memberships, requestId);
  const [read, manage] = await Promise.all([can("organization.metering.read"), can("organization.metering.write")]);
  return read.allow ? { manage: manage.allow } : null;
}

function publicEntry(e: CreditEntry, showActor: boolean, self: string): PublicCreditEntry {
  return {
    id: e.id,
    kind: e.kind,
    amount: e.amount,
    balanceAfter: e.balanceAfter,
    appId: e.appId,
    actor: showActor || e.actor === self ? e.actor : null,
    ref: showActor || e.actor === self ? e.ref : null,
    createdAt: e.createdAt.toISOString(),
  };
}

export async function handleGetCredits(env: Env, requestId: string, actor: ActorContext, orgId: string, orgPublic: string, now = new Date()): Promise<Response> {
  if (!env.PLATFORM_DB || !env.MEMBERSHIP_WORKER || !env.POLICY_WORKER) return errorResponse("internal_error", "Service misconfigured", 503, requestId);
  const who = await access(env, actor, orgId, requestId);
  if (!who) return errorResponse("not_found", "Not found", 404, requestId);

  const repo = createCreditsRepository(createSqlExecutor(env.PLATFORM_DB));
  const grant = await planGrant(env, orgPublic, requestId);
  const applied = await repo.applyGrant(orgPublic, grant, grantPeriod(now), `cre_${crypto.randomUUID()}`, now);
  if (!applied.ok) return errorResponse("internal_error", "Credits could not be read", 500, requestId);
  const [account, entries] = await Promise.all([repo.account(orgPublic), repo.entries(orgPublic, RECENT)]);
  if (!account.ok || !entries.ok) return errorResponse("internal_error", "Credits could not be read", 500, requestId);

  const body: PublicCredits = {
    balance: account.value.balance,
    grant: { amount: account.value.planGrant, period: account.value.grantPeriod },
    reserved: account.value.reserved,
    recent: entries.value.map((e) => publicEntry(e, who.manage, actor.subjectId)),
  };
  return successResponse(body, requestId);
}

export async function handleGetCreditUsage(request: Request, env: Env, requestId: string, actor: ActorContext, orgId: string, orgPublic: string, now = new Date()): Promise<Response> {
  if (!env.PLATFORM_DB || !env.MEMBERSHIP_WORKER || !env.POLICY_WORKER) return errorResponse("internal_error", "Service misconfigured", 503, requestId);
  const period = new URL(request.url).searchParams.get("period") ?? grantPeriod(now);
  const m = PERIOD_RE.exec(period);
  if (!m) return validationError(requestId, "period must be a month: YYYY-MM");
  const who = await access(env, actor, orgId, requestId);
  if (!who) return errorResponse("not_found", "Not found", 404, requestId);

  const from = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  const to = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1));
  const usage = await createCreditsRepository(createSqlExecutor(env.PLATFORM_DB)).usage(orgPublic, from, to);
  if (!usage.ok) return errorResponse("internal_error", "Credits could not be read", 500, requestId);

  const body: PublicCreditUsage = {
    period,
    total: usage.value.byApp.reduce((n, r) => n + r.credits, 0),
    byApp: usage.value.byApp.map((r) => ({ appId: r.key, credits: r.credits, jobs: r.jobs })),
    byMember: who.manage ? usage.value.byActor.map((r) => ({ actor: r.key, credits: r.credits, jobs: r.jobs })) : [],
  };
  return successResponse(body, requestId);
}
