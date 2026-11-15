-- Seed 039 (EC-003, D-EC-01, D-EC-02). `features.flags`: staff overrides for the central feature
-- flag registry (`packages/contracts/src/feature-flags.ts`). Empty: every flag takes its
-- environment default (ON in local and staging, the stored switch in production and test). A
-- change goes through `settings:set` with a reason and an audit row. No existing switch changes.
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.flags', '{"overrides":{}}',
   'Feature flag overrides for this environment (EC-003); empty means every flag takes its environment default')
ON CONFLICT (key) DO NOTHING;
