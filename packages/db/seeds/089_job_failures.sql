-- Seed 089 (G-26, Track G hardening; TD-13, TD-14). Idempotent; new keys only.
-- * features.admin_job_failures: stored off; the console list reads either way, retry and discard
--   need it on.
-- * ops.job_failures.retention_days 30: how long dead-letter rows are kept (an estimate set at build;
--   the purge job is listed as not built in docs/hardening/G-26-RECORD.md).
INSERT INTO settings (key, value, description) VALUES
  ('features.admin_job_failures', '{"enabled":false}', 'Ops (G-26): console retry and discard of failed background jobs'),
  ('ops.job_failures', '{"retention_days":30}', 'Ops (G-26): days dead-letter rows are kept; an estimate set at build')
ON CONFLICT (key) DO NOTHING;
