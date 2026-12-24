-- People the owner has added. Which apps each one can open lives in Cloudflare Access groups (one per app),
-- so Cloudflare enforces it; this table keeps the rest.
CREATE TABLE person (
  email TEXT PRIMARY KEY,            -- lower case
  name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  ai_allowed INTEGER NOT NULL DEFAULT 0,
  ai_cap_usd REAL,                   -- monthly limit on the shared key, NULL = no limit
  added_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Encrypted AI keys, prices and other settings. Keys are AES-GCM encrypted with KEY_SECRET.
CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per AI call made with the shared key.
CREATE TABLE ai_call (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  email TEXT NOT NULL,
  app TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0
);
CREATE INDEX ai_call_email_at ON ai_call (email, at);

-- What the owner changed, newest first on the Log page.
CREATE TABLE change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  what TEXT NOT NULL
);
