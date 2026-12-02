-- Seed 111 (Scenario 2 W3.01 exact product specification, 3 Dec 2026). Idempotent; runs in every
-- environment. No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a
-- staff change.
-- * features.plan_specification: stored off. With it off every specification route answers 404 and
--   the Plan Studio shows no Specification panel.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_specification', '{"enabled":false}',
   'W3.01: exact product specification lines per room surface and element (maker, code, finish, sheen, source); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
