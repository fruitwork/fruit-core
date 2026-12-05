-- 307_apps_registry
-- Fruit.work's app registry (FC3): every app's validated manifest (fruit-app.yaml as JSON), the
-- file types it opens (derived from the manifest, for the drive's Open with and icons), and each
-- org's enablement (no row = on: every available app is on in every org until an admin turns it
-- off). Apps are registered by their own deploy identity through PUT /v1/admin/apps/{id}/manifest;
-- a manifest that fails validation is refused and never stored.
-- Bounded context: apps

CREATE TABLE IF NOT EXISTS apps_apps (
  id            TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 31),
  name          TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  contracts_v   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'unavailable', 'refused')),
  registered_by TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- table apps_apps: One registered Fruit.work app (the manifest id is the key: "pdf").
-- column apps_apps.manifest_json: The validated manifest, as registered.
-- column apps_apps.manifest_hash: sha256 of the manifest's canonical JSON (keys sorted); an identical re-registration changes nothing.
-- column apps_apps.contracts_v: The @fruit/contracts version core validated the manifest with.
-- column apps_apps.registered_by: The deploy identity that registered it (repo:<owner>/<name>@<ref>).

CREATE TABLE IF NOT EXISTS apps_file_types (
  app_id          TEXT NOT NULL REFERENCES apps_apps (id) ON DELETE CASCADE,
  mime            TEXT NOT NULL,
  extensions_json TEXT NOT NULL,
  opens           INTEGER NOT NULL CHECK (opens IN (0, 1)),
  preview         TEXT NOT NULL CHECK (preview IN ('thumbnail', 'text', 'none')),
  PRIMARY KEY (app_id, mime)
);

-- table apps_file_types: The media types an app handles, one row per (app, mime); rewritten on every registration.

CREATE INDEX IF NOT EXISTS apps_file_types_mime_idx ON apps_file_types (mime) WHERE opens = 1;

CREATE TABLE IF NOT EXISTS apps_org_apps (
  org_id     TEXT NOT NULL,
  app_id     TEXT NOT NULL,
  enabled    INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (org_id, app_id)
);

-- table apps_org_apps: An org admin's choice for one app; no row means the app is on.
