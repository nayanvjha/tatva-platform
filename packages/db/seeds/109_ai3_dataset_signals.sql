-- Seed 109 (AI3-12 dataset signals, 2 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.dataset_signals: stored off. The revision reason routes answer 404 and no screen shows
--   the picker until the founder switches it on; the workspace keep writes no preference pair. The
--   flag is a consent gate (testingDefault false), so staging keeps this stored value too.
INSERT INTO settings (key, value, description) VALUES
  ('features.dataset_signals', '{"enabled":false}',
   'AI3-12: revision reason picker for professionals and preference pairs with consent; off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
