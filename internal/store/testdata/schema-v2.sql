CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE versions (
  seq INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  author TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  ir_version TEXT NOT NULL,
  state TEXT NOT NULL,
  parent_seq INTEGER NOT NULL DEFAULT 0,
  rollback_of INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE publish_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_seq INTEGER,
  trigger_by TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  base_hash TEXT NOT NULL DEFAULT '',
  errors_json TEXT NOT NULL DEFAULT '[]',
  diff_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX one_active_publish
  ON publish_runs((state IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING')))
  WHERE state IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING');
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  password_updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL DEFAULT '',
  ip TEXT,
  user_agent TEXT
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  ip TEXT
);
CREATE TABLE certificates (
  name TEXT PRIMARY KEY,
  sans_json TEXT NOT NULL DEFAULT '[]',
  not_after TEXT,
  updated_at TEXT NOT NULL
);
INSERT INTO schema_migrations(version, applied_at) VALUES
  (1, '2026-07-20T14:09:51Z'),
  (2, '2026-07-22T15:33:38Z');
