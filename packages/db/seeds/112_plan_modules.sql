-- Seed 112 (Scenario 2 W3.03 modular kitchen, 3 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.plan_modules: stored off. With it off every cabinet API route answers 404 (the read,
--   PUT, fill, CSV and schedule PDF routes). The web Plan Studio's configurator follows its own
--   PLAN_MODULES variable (web-features), and the editor's ordinary plan save stores cabinet runs
--   whatever this switch says (they are part of the scene).
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_modules', '{"enabled":false}',
   'W3.03: modular kitchen cabinets on plan walls (fill, checks, schedule, parts and cut list); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
