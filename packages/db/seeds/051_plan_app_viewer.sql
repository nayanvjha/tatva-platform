-- Seed 051 (BF-151, running DS-041). One switch, stored off: `features.plan_app_viewer`, the phone
-- app's read-only home plan viewer and its "Ask about this plan" sheet. The SD-27 addendum of
-- 16 Nov 2026 opens it "behind a switch that is off"; the registry marks it `testingDefault: false`,
-- so staging keeps this stored value too until the founder asks for the phone walk (D-BF-1512).
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_app_viewer', '{"enabled":false}',
   'Home plans in the phone app (BF-151): read-only viewer and conversation sheet; off until the founder asks')
ON CONFLICT (key) DO NOTHING;
