-- Seed 110 (AI3-14 Studio layout, 2 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- No migration and no route: the Studio layout rearranges the existing workspace screens on the web
-- and the phone over the same workspace project data.
-- * features.studio_ux: stored off. With it off every screen keeps today's layout. Like its
--   neighbours it has no testingDefault, so local and staging show the Studio layout for the walk.
INSERT INTO settings (key, value, description) VALUES
  ('features.studio_ux', '{"enabled":false}',
   'AI3-14: the Studio layout (web project steps and versions left, Tatva AI and inspector right; phone sheet tabs); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
