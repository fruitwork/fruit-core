-- 311_metering_credits
-- FC8: credits. One account per organization holds its balance; every change to it is an
-- append-only entry; a job reserves its price before it runs and settles (charging what it used,
-- giving back the rest) or is released (everything back) when it ends. Work in a browser or a live
-- session is free and never touches these tables. Amounts are whole credits.
-- Bounded context: metering

CREATE TABLE IF NOT EXISTS metering_credit_accounts (
  org_id        TEXT PRIMARY KEY,
  balance       INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  plan_grant    INTEGER NOT NULL DEFAULT 0 CHECK (plan_grant >= 0),
  grant_period  TEXT,
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS metering_credit_entries (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('grant','topup','reserve','settle','release','refund','adjust')),
  amount         INTEGER NOT NULL,
  balance_after  INTEGER NOT NULL,
  app_id         TEXT,
  actor          TEXT,
  ref            TEXT,
  reservation_id TEXT,
  created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS metering_credit_entries_org_idx
  ON metering_credit_entries (org_id, created_at);

CREATE TABLE IF NOT EXISTS metering_credit_reservations (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL,
  app_id      TEXT NOT NULL,
  actor       TEXT,
  ref         TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  base        INTEGER NOT NULL DEFAULT 0 CHECK (base >= 0),
  per_second  INTEGER NOT NULL DEFAULT 0 CHECK (per_second >= 0),
  charged     INTEGER CHECK (charged IS NULL OR (charged >= 0 AND charged <= amount)),
  state       TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','settled','released')),
  closed_by   TEXT,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  closed_at   TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS metering_credit_reservations_ref_idx
  ON metering_credit_reservations (org_id, ref);

CREATE INDEX IF NOT EXISTS metering_credit_reservations_open_idx
  ON metering_credit_reservations (state, expires_at);

CREATE INDEX IF NOT EXISTS metering_credit_reservations_usage_idx
  ON metering_credit_reservations (org_id, state, closed_at);

-- table metering_credit_accounts: One credit balance per organization, with its plan's monthly grant.
-- column metering_credit_accounts.grant_period: The month (YYYY-MM, UTC) whose grant was applied last.
-- table metering_credit_entries: Append-only ledger of every change to a balance (signed amounts).
-- column metering_credit_entries.ref: What it was for: a job (job_…), a top-up order, a month.
-- table metering_credit_reservations: Credits held for one piece of work until it settles or is released.
-- column metering_credit_reservations.base: The work's price before time (per job, per operation, per input page).
-- column metering_credit_reservations.per_second: Its price per runner second; settling by time charges base + per_second × seconds.
-- column metering_credit_reservations.charged: What the work used, set when it settles (at most the amount held).
-- column metering_credit_reservations.closed_by: A random token naming the call that closed it, so the batch's later statements apply only for that call.
