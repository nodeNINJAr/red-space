CREATE TABLE workspace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL CHECK (json_valid(settings_json))
);

CREATE TABLE pages (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES pages(id) DEFERRABLE INITIALLY DEFERRED,
  section TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'folder', 'subject', 'journal', 'resources', 'database')),
  removed TEXT NOT NULL CHECK (removed IN ('', 'trash', 'archive')),
  position INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX pages_parent_idx ON pages(parent_id, position);

CREATE TABLE database_definitions (
  page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  columns_json TEXT NOT NULL CHECK (json_valid(columns_json))
);
CREATE TABLE database_entries (
  database_id TEXT NOT NULL REFERENCES database_definitions(page_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  values_json TEXT NOT NULL CHECK (json_valid(values_json)),
  PRIMARY KEY (database_id, id)
);

CREATE TABLE page_history (
  id INTEGER PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  changed INTEGER NOT NULL,
  page_json TEXT NOT NULL CHECK (json_valid(page_json))
);
CREATE INDEX page_history_time_idx ON page_history(page_id, changed DESC);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  relative_path TEXT NOT NULL UNIQUE,
  bytes INTEGER NOT NULL CHECK (bytes >= 0)
);

CREATE VIRTUAL TABLE page_search USING fts5(
  id UNINDEXED, title, properties, content,
  tokenize = 'unicode61 remove_diacritics 2'
);
