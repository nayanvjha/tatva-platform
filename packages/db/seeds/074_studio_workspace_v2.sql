-- Seed 074 (G-12, Track G Studio workspace). `features.studio_workspace_v2` is stored off; its registry
-- entry has no testingDefault, so local and staging read it on and production keeps it off. It shows the
-- Studio tools (mask layer and version tools); each tool also needs its own G-11 flag. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.studio_workspace_v2', '{"enabled":false}',
   'Studio workspace (G-12): mask layer, masked edits and version tools in the AI workspace; off in production')
ON CONFLICT (key) DO NOTHING;
