-- Seed 140 (AHS-P05.1, web 3D editor shell, 12 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.editor_3d: stored off. Conflict C9 option A (12 Dec 2026): `editor_3d` is the web 3D
--   editor switch. The registry keeps the stored switch in local and staging too
--   (testingDefault false), so this row keeps the editor off everywhere until staff turn it on
--   after AHS-P05.2 to P05.5 land. Phone 3D gets its own switch in AHS-P08.2.
INSERT INTO settings (key, value, description) VALUES
  ('features.editor_3d', '{"enabled":false}',
   'AHS-P05.1: the web 3D editor workspace in Plan Studio (Simple and Professional); off until the founder''s gates pass')
ON CONFLICT (key) DO NOTHING;
