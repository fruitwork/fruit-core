export interface Env {
  PLATFORM_DB?: D1Database;
  MEMBERSHIP_WORKER?: Fetcher;
  POLICY_WORKER?: Fetcher;
  /** The plan's monthly credits grant (FC8). */
  BILLING_WORKER?: Fetcher;
  ENVIRONMENT: string;
}
