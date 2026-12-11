-- Seed 117 (AHS-P02.5, furniture part model, 11 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.part_model: stored off. With it off GET /plans/{id}/parts and
--   POST /plans/{id}/parts/apply answer 404, and a plain plan save cannot write a part spec (the
--   stored one is carried, whatever this switch says).
INSERT INTO settings (key, value, description) VALUES
  ('features.part_model', '{"enabled":false}',
   'AHS-P02.5: furniture part model (named parts made by a family generator, edited by part commands); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
