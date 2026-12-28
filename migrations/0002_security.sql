-- Sign-ins that Cloudflare Access refused. Cloudflare keeps its sign-in log for 24 hours on the free plan, so the
-- console copies refused ones here every 15 minutes and keeps them 90 days.
CREATE TABLE signin_refused (
  ray_id TEXT PRIMARY KEY,
  at TEXT NOT NULL,                  -- UTC, "YYYY-MM-DD HH:MM:SS"
  app TEXT NOT NULL DEFAULT '',
  host TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX signin_refused_at ON signin_refused (at);
