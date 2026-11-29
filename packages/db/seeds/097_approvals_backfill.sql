-- Seed 097 (Scenario 2 W0.04, the unified approval record). Idempotent; new key only.
-- * ops.approvals_backfill.mode dry_run: the daily approvals backfill counts older decisions and
--   writes nothing until staff set it to live (then off once the counts are zero).
INSERT INTO settings (key, value, description) VALUES
  ('ops.approvals_backfill', '{"mode":"dry_run"}', 'Ops (W0.04): approvals rows for decisions made before the record: off, dry_run or live')
ON CONFLICT (key) DO NOTHING;
