-- 308_jobs_generic
-- Fruit.work's generic jobs (FC4): a job names the app whose runner does it (app_id) and an
-- operation from that app's manifest, so the CHECK listing PDF operations goes. SQLite cannot
-- drop a CHECK in place: the table is rebuilt with the same columns plus app_id, every row copied
-- across as a pdf job (the only app that ran jobs before), and the indexes made again.
-- Bounded context: jobs

CREATE TABLE IF NOT EXISTS jobs_jobs_next (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  app_id        TEXT NOT NULL DEFAULT 'pdf',
  operation     TEXT NOT NULL CHECK (length(operation) BETWEEN 1 AND 40),
  status        TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  inputs_json   TEXT NOT NULL,
  options_json  TEXT NOT NULL DEFAULT '{}',
  output_mode   TEXT NOT NULL CHECK (output_mode IN ('version', 'document', 'files')),
  result_json   TEXT,
  error_code    TEXT,
  error_message TEXT,
  pages         INTEGER,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT NOT NULL,
  actor_kind    TEXT NOT NULL CHECK (actor_kind IN ('user', 'agent', 'mcp', 'api')),
  actor_email   TEXT,
  created_at    TEXT NOT NULL,
  started_at    TEXT,
  finished_at   TEXT,
  expires_at    TEXT
);

INSERT INTO jobs_jobs_next (id, org_id, app_id, operation, status, inputs_json, options_json, output_mode, result_json, error_code, error_message, pages, attempts, created_by, actor_kind, actor_email, created_at, started_at, finished_at, expires_at)
  SELECT id, org_id, 'pdf', operation, status, inputs_json, options_json, output_mode, result_json, error_code, error_message, pages, attempts, created_by, actor_kind, actor_email, created_at, started_at, finished_at, expires_at FROM jobs_jobs;

DROP TABLE jobs_jobs;

ALTER TABLE jobs_jobs_next RENAME TO jobs_jobs;

-- table jobs_jobs: One job: an operation of one app, run in that app's runner on stored versions.
-- column jobs_jobs.app_id: The app (apps_apps.id) whose runner runs the job.
-- column jobs_jobs.operation: One of that app's manifest jobs.operations[].name.
-- column jobs_jobs.inputs_json: [{"docId": "<uuid>", "version": n}] in order; the version is fixed when the job is created.
-- column jobs_jobs.options_json: The operation's options, passed to the runner; cleared to {} when the job ends (they may hold terms, values or arguments).
-- column jobs_jobs.result_json: {"documents": [{"docId","version"}], "files": [{"name","type","size","r2Key"}]} once it succeeded.
-- column jobs_jobs.created_by: The public actor id (usr_/sp_) the job acts as: its reads and writes go through files-worker as that actor.
-- column jobs_jobs.actor_email: The verified email of that actor, so a guest's job keeps the access shared with that email.
-- column jobs_jobs.expires_at: When result files are removed.

CREATE INDEX IF NOT EXISTS jobs_jobs_org_created_idx
  ON jobs_jobs (org_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS jobs_jobs_org_active_idx
  ON jobs_jobs (org_id, status) WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS jobs_jobs_expires_idx
  ON jobs_jobs (expires_at) WHERE expires_at IS NOT NULL;
