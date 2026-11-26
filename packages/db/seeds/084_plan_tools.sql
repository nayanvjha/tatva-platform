-- Seed 084 (G-22, Track G Plan Studio tools; 12_FLOORPLAN_3D sections 5 and 6). Idempotent; new keys
-- only. Plan Studio reads its own switches from the web server's variables (PLAN_TAPE_MEASURE,
-- PLAN_CEILINGS, PLAN_SAVED_CAMERAS; registry default on in local and staging, off in production);
-- these rows are the console's record of the same switches, stored off.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_tape_measure', '{"enabled":false}', 'Plan Studio (G-22): running dimensions along every wall; the web reads PLAN_TAPE_MEASURE'),
  ('features.plan_ceilings', '{"enabled":false}', 'Plan Studio (G-22): 3D ceilings, open door leaves and the sun by hour; the web reads PLAN_CEILINGS'),
  ('features.plan_saved_cameras', '{"enabled":false}', 'Plan Studio (G-22): saved 3D views kept with the plan; the web reads PLAN_SAVED_CAMERAS')
ON CONFLICT (key) DO NOTHING;
