-- Seed 112 (Scenario 2 W3.03 modular kitchen, 3 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.plan_modules: stored off. With it off every cabinet route answers 404 and the Plan
--   Studio shows no "Design cabinets" entry.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_modules', '{"enabled":false}',
   'W3.03: modular kitchen cabinets on plan walls (fill, checks, schedule, parts and cut list); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
