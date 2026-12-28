CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enabled INTEGER NOT NULL DEFAULT 1,
  triggers TEXT NOT NULL,          -- JSON array: comment, message, story
  keywords TEXT NOT NULL,          -- JSON array; "*" matches anything
  media_id TEXT,                   -- comments on one post only; NULL = any post
  message TEXT NOT NULL,
  button_title TEXT,
  button_url TEXT,
  public_reply TEXT,
  reset_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- One row per event that matched a rule. The person's text is never stored.
CREATE TABLE sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  rule_id INTEGER REFERENCES rules(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,              -- comment, live, message, story
  person_id TEXT NOT NULL,
  username TEXT,
  comment_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued', -- queued, sending, waiting, sent, unknown, failed
  reason TEXT,
  public_reply TEXT,               -- sent, failed
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX sends_person ON sends (rule_id, person_id, created_at);
CREATE INDEX sends_created ON sends (created_at);
