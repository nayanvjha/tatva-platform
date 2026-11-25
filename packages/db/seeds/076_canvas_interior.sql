-- Seed 076 (G-14, Track G Creative Canvas interior tools). `features.canvas_interior_tools` is stored
-- off; its registry entry has no testingDefault, so local and staging read it on and production keeps
-- it off. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_interior_tools', '{"enabled":false}',
   'Creative Canvas interior tools (G-14): import sources, product cards, palettes, presets, Present; off in production')
ON CONFLICT (key) DO NOTHING;
