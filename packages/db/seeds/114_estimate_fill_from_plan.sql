-- Seed 114 (Scenario 2 W3.06 plan-derived estimates, 3 Dec 2026). Idempotent; runs in every
-- environment. No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a
-- staff change.
-- * features.estimate_fill_from_plan: stored off. With it off, "Fill from plan" answers 404; the
--   project record (`features.project_record`) must also be on.
INSERT INTO settings (key, value, description) VALUES
  ('features.estimate_fill_from_plan', '{"enabled":false}',
   'W3.06: fill a project estimate draft from the linked plan''s measured BOQ quantities, with a traceable source per line; off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
