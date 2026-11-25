-- Seed 067 (G-04, Track G website). The editorial public website switch.
-- The editorial homepage and the /product, /studio, /ai, /pricing, /search and /welcome pages on the
-- public web host. Stored off; the registry entry `site_editorial` has no testingDefault, so local and
-- staging read it on (master plan rule 4) and production keeps the G-03 interim home until the
-- founder turns it on. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.site_editorial', '{"enabled":false}',
   'Editorial website (G-04): the new homepage and product, Studio, AI, pricing, search and welcome pages on the public host; off in production until the founder turns it on')
ON CONFLICT (key) DO NOTHING;
