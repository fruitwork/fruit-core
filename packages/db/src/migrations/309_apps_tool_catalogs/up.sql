-- 309_apps_tool_catalogs
-- Each app's tool catalog (FC5): the tools the MCP gateway offers through tool_search / tool_call.
-- The app's deploy identity uploads it after its manifest (PUT /v1/admin/apps/{id}/catalog); core
-- validates it with @fruit/contracts/tools and replaces the stored one. Removed with its app.
-- Bounded context: apps

CREATE TABLE IF NOT EXISTS apps_tool_catalogs (
  app_id        TEXT PRIMARY KEY REFERENCES apps_apps (id) ON DELETE CASCADE,
  catalog_json  TEXT NOT NULL,
  catalog_hash  TEXT NOT NULL,
  tool_count    INTEGER NOT NULL CHECK (tool_count BETWEEN 1 AND 500),
  registered_by TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- table apps_tool_catalogs: One app's validated tool catalog ({catalogVersion, app, tools[]}).
-- column apps_tool_catalogs.catalog_hash: sha256 of the catalog's canonical JSON; an identical upload changes nothing.
-- column apps_tool_catalogs.registered_by: The deploy identity that uploaded it (repo:<owner>/<name>@<ref>).
