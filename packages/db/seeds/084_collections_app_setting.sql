-- Seed 071 (G-08, Track G collections on the phone). The app switch for the Collections segment
-- and screens. Stored off; the registry entry has no testingDefault, so local and staging read it
-- on (it also needs `features.design_collections`). Production keeps it off. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.design_collections_app', '{"enabled":false}',
   'Collections in the app (G-08): the Ideas tab segment and the phone collections screens; off in production')
ON CONFLICT (key) DO NOTHING;
