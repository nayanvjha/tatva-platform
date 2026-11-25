-- Seed 065 (G-01, Track G design system foundation). The web dark theme switch (D-G-09).
-- The dark token set is built and shipped off: the registry entry `dark_theme` has
-- testingDefault false, so this stored switch decides in every environment, including staging.
-- Off means the web sets data-theme="light" on every page. Turn on only after the founder records
-- D-G-09 as "on". Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.dark_theme', '{"enabled":false}',
   'Dark theme on the web (G-01, D-G-09): the dark colour tokens apply only when this is on; off until the founder turns dark mode on')
ON CONFLICT (key) DO NOTHING;
