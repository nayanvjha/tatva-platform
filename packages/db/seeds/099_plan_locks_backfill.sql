-- Seed 099 (Scenario 2 W1.07, plan locks on the server). Idempotent; new key only.
-- * ops.plan_locks_backfill.mode dry_run: the daily backfill counts the locks kept only in
--   home_projects.design and writes nothing until staff set it to live.
INSERT INTO settings (key, value, description) VALUES
  ('ops.plan_locks_backfill', '{"mode":"dry_run"}', 'Ops (W1.07): copy project design locks onto their plans: off, dry_run or live')
ON CONFLICT (key) DO NOTHING;
