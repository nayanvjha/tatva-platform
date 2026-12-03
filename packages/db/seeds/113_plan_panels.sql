-- Seed 113 (Scenario 2 W3.05 wall panels, 3 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.plan_panels: stored off. With it off every panel API route answers 404. The web
--   panel tool follows its own PLAN_PANELS variable, and the editor's ordinary save stores panel
--   designs whatever this switch says (they are part of the scene).
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_panels', '{"enabled":false}',
   'W3.05: wall panel designs on plan walls (layout around openings, schedule, BOQ lines, DXF profile); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
