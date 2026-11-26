-- Seed 081 (G-17, Track G canvas on the phone). `features.canvas_phone` is stored off; its registry entry
-- has no testingDefault, so local and staging read it on and production keeps it off. While off, the
-- phone keeps the A4 board editor exactly as before. Idempotent; no personal data.
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_phone', '{"enabled":false}',
   'Creative Canvas on the phone (G-17): the canvas editor in the app; off keeps the A4 board editor')
ON CONFLICT (key) DO NOTHING;
