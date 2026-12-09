-- Each background service writes a heartbeat so /api/health can tell whether it is alive.
-- Not tenant data: no workspace, no row-level security.
CREATE TABLE IF NOT EXISTS heartbeats (
  service text PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT now(),
  info    jsonb NOT NULL DEFAULT '{}'
);
GRANT SELECT, INSERT, UPDATE ON heartbeats TO ftm_app;
