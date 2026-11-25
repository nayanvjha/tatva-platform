-- Seed 069 (G-06, Track G collections admin). The console Collections switch and the expiry warning.
-- `features.design_collections_admin` is stored off; its registry entry has no testingDefault, so
-- local and staging read it on and production keeps it off. `collections.expiry_warning_days` (30,
-- a target) is how far ahead the Expiry view lists items whose licence ends. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.design_collections_admin', '{"enabled":false}',
   'Collections console (G-06): Taxonomy, Collections, Ingestion, Tagging and Expiry for staff; off in production'),
  ('collections.expiry_warning_days', '30',
   'Collections (G-06): days ahead the Expiry view lists items whose asset or licence expires; a target')
ON CONFLICT (key) DO NOTHING;
