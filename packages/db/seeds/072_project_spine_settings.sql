-- Seed 072 (G-10, Track G project spine). `features.project_spine` is stored off; its registry entry
-- has no testingDefault, so local and staging read it on and production keeps it off. While it is on,
-- the worker's J-55 links existing designs and boards into each owner's "My designs" project.
-- `projects.max_members` (8, a target set at build, not a measured figure) is the people on one
-- project besides the owner. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.project_spine', '{"enabled":false}',
   'Project spine (G-10): project members, assets, the library and save to project; off in production'),
  ('projects.max_members', '8',
   'Project spine (G-10): people on one project besides the owner; a target')
ON CONFLICT (key) DO NOTHING;
