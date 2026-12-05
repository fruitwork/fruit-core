// Credits (FC8): what cloud work costs an organization. Each org has one balance, topped up to
// its plan's monthly grant at the start of every month (UTC) and by purchases. A job reserves
// its price before it runs, then settles (it is charged what it used, at most what it held, and
// gets the rest back) or is released (everything back: it failed, was canceled or never ran).
// Work in the browser or in a live session (FC7) is free and never checks credits.
//
// Prices come from the app's manifest (`prices`, unit → credits). Units core meters itself:
//   job          per job, any operation
//   <operation>  per job of that operation, camelCased (`page_ocr` → `pageOcr`)
//   inputPage    per page of the job's inputs (the stored page counts)
//   runnerSecond per second the runner took, rounded up
// A unit the manifest does not price is free.

/** The entitlement (billing plans) whose quantity is the org's monthly grant. */
export const CREDITS_GRANT_ENTITLEMENT = "credits.monthly_grant";
/** The grant when billing has none for the org, or cannot be reached. */
export const CREDITS_FREE_GRANT = 500;
/** An unlimited plan's grant is capped here. */
export const CREDITS_GRANT_CEILING = 1_000_000;
/** Runner seconds a job holds credits for: the most it may be charged for time. */
export const CREDITS_RESERVE_SECONDS = 300;
/** An open reservation older than this is released by housekeeping (the job is long gone). */
export const CREDITS_RESERVATION_TTL_MS = 2 * 60 * 60 * 1000;
/** The error a job beyond the balance gets (402). */
export const INSUFFICIENT_CREDITS = "insufficient_credits";

export type CreditEntryKind = "grant" | "topup" | "reserve" | "settle" | "release" | "refund" | "adjust";
export type CreditReservationState = "open" | "settled" | "released";

/** A price unit for an operation's name: `page_ocr` → `pageOcr`. */
export function operationUnit(operation: string): string {
  return operation.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

export interface JobCostInput {
  operation: string;
  /** Pages across the job's inputs (unknown page counts count as 0). */
  inputPages: number;
  /** Seconds the runner took (charge), or CREDITS_RESERVE_SECONDS (reserve). */
  runnerSeconds: number;
}

const price = (prices: Record<string, number> | undefined, unit: string) => {
  const v = prices?.[unit];
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0;
};

/** What a job costs at these prices, in whole credits. */
export function jobCost(prices: Record<string, number> | undefined, input: JobCostInput): number {
  const seconds = Math.max(0, Math.ceil(input.runnerSeconds));
  const pages = Math.max(0, Math.floor(input.inputPages));
  return price(prices, "job") + price(prices, operationUnit(input.operation)) + price(prices, "inputPage") * pages + price(prices, "runnerSecond") * seconds;
}

/** What a job holds before it runs: its price with the most runner time it may use. */
export function jobReservation(prices: Record<string, number> | undefined, operation: string, inputPages: number): number {
  return jobCost(prices, { operation, inputPages, runnerSeconds: CREDITS_RESERVE_SECONDS });
}

/** The month a grant belongs to: `2026-12` (UTC). */
export function grantPeriod(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** GET /v1/organizations/{org}/credits */
export interface PublicCredits {
  balance: number;
  /** The plan's monthly grant, and the month it was last applied. */
  grant: { amount: number; period: string | null };
  /** Held by work that has not finished. */
  reserved: number;
  recent: PublicCreditEntry[];
}

export interface PublicCreditEntry {
  id: string;
  kind: CreditEntryKind;
  /** Signed: what it added to (or took from) the balance. */
  amount: number;
  balanceAfter: number;
  appId: string | null;
  actor: string | null;
  ref: string | null;
  createdAt: string;
}

/** GET /v1/organizations/{org}/credits/usage?period=YYYY-MM: what settled work was charged. */
export interface PublicCreditUsage {
  period: string;
  total: number;
  byApp: Array<{ appId: string; credits: number; jobs: number }>;
  byMember: Array<{ actor: string; credits: number; jobs: number }>;
}
