/**
 * Pure helpers for the Credits cards on the Usage page (FC8).
 *
 * Dependency-free so the month list, labels and member names are unit-tested in isolation. The
 * React wiring lives in `app/(app)/orgs/[orgSlug]/usage/page.tsx`; the data comes from
 * `@fruit/sdk` (`metering.getCredits` / `getCreditUsage`).
 */

import type { CreditEntryKind, PublicCreditEntry } from "@fruit/contracts/credits";

/** The last `count` months, newest first, as `YYYY-MM` (UTC). */
export function recentPeriods(now: Date, count = 6): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** `2026-12` → `December 2026`. */
export function periodLabel(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return period;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

const KIND_LABELS: Record<CreditEntryKind, string> = {
  grant: "Monthly credits",
  topup: "Credits bought",
  reserve: "Held for a job",
  settle: "Job finished: unused credits back",
  release: "Job did not finish: credits back",
  refund: "Refund",
  adjust: "Adjustment",
};

export function entryLabel(kind: CreditEntryKind): string {
  return KIND_LABELS[kind] ?? kind;
}

/** `+500` / `−3` / `0`, grouped. */
export function signedCredits(amount: number): string {
  const n = Math.abs(amount).toLocaleString("en-US");
  return amount > 0 ? `+${n}` : amount < 0 ? `−${n}` : "0";
}

export function formatCredits(n: number): string {
  return n.toLocaleString("en-US");
}

/** What an entry says about who and what, for the person reading it. */
export function entryDetail(e: Pick<PublicCreditEntry, "appId" | "actor" | "ref">, nameOf: (actor: string) => string): string {
  const parts: string[] = [];
  if (e.appId) parts.push(e.appId);
  if (e.actor) parts.push(nameOf(e.actor));
  if (e.ref) parts.push(e.ref);
  return parts.join(" · ");
}

export interface MemberLike {
  subjectId: string;
  displayName?: string | null;
  email?: string | null;
}

/** A member's name from the org's members, else their id. `you` for the reader. */
export function memberNamer(members: readonly MemberLike[], selfId?: string | null): (actor: string) => string {
  const byId = new Map(members.map((m) => [m.subjectId, m.displayName?.trim() || m.email || m.subjectId]));
  return (actor) => (selfId && actor === selfId ? "You" : (byId.get(actor) ?? actor));
}

/** Each row's share of the largest, 0–100, for bars. */
export function shareOfMax(rows: ReadonlyArray<{ credits: number }>): number[] {
  const max = rows.reduce((m, r) => Math.max(m, r.credits), 0);
  return rows.map((r) => (max > 0 ? Math.round((r.credits / max) * 100) : 0));
}
