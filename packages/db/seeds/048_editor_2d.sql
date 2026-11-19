-- Seed 048 (EC-012 stage 3, home design ecosystem Prompt 012, D-EC-1214): the 2D room editor's own
-- switch. Idempotent; runs in every environment. Stored off, like every own switch: by the EC-003
-- rules `local` and `staging` show it on, and `production` and `test` follow the stored value, so
-- production stays off until the founder turns it on (the room designer itself is off there too).
-- Off: a room design opens to look at, with no editing tools.
INSERT INTO settings (key, value, description) VALUES
  ('features.editor_2d', '{"enabled":false}',
   'EC-012 stage 3: editing a room on the phone (the 2D room editor); needs features.design_studio')
ON CONFLICT (key) DO NOTHING;
