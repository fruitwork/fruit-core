-- 310_identity_app_tokens
-- FC6: app tokens (`fwa_`) replace editor tokens (300) with the same limits. The console hands an
-- app's tab one of these instead of its own session token. A token is minted from a session, names
-- one app, one organization and optionally one document, lives at most 8 hours and never past its
-- session, and dies with the session. The edge accepts it only on that app's routes for that org
-- (and that document, when it names one). Only hashes are stored. identity_editor_tokens is no
-- longer read; its rows expired within 8 hours of this migration (drop: BACKLOG).
-- Bounded context: identity

CREATE TABLE IF NOT EXISTS identity_app_tokens (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL REFERENCES identity_sessions(id),
  user_id      TEXT NOT NULL REFERENCES identity_users(id),
  token_hash   TEXT NOT NULL,
  app_id       TEXT NOT NULL CHECK (length(app_id) BETWEEN 2 AND 31),
  org_id       TEXT NOT NULL,
  document_id  TEXT,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS identity_app_tokens_hash_idx
  ON identity_app_tokens (token_hash);

CREATE INDEX IF NOT EXISTS identity_app_tokens_session_idx
  ON identity_app_tokens (session_id);

-- table identity_app_tokens: Short-lived app tokens, each scoped to one app, one org and optionally one document. Only token hashes stored.
-- column identity_app_tokens.token_hash: SHA-256 hash of the token's secret. Raw token never stored.
-- column identity_app_tokens.app_id: The registered app (apps_apps.id) the token may act for.
-- column identity_app_tokens.document_id: The one document it may touch, or NULL for the app's org-level pages.
