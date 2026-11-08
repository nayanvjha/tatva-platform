-- Seed 032 (Project Record Part 1, PR1.1; D-PR1-20, D-PR1-21). Idempotent; runs in every environment after
-- every migration.
-- * features.project_record off in every environment (FeatureSwitchSetting shape); staging turns it on through
--   STAGING_FEATURES in PR1.5 only, production stays off until the founder says so.
-- * Three `limits.rate` keys, each added only when it is missing, so a value staff already set is kept. The
--   values are estimates, to be tuned after the founder walk: projects a professional may start per day,
--   estimates sent per project per hour, and nudges per project per day.
INSERT INTO settings (key, value, description) VALUES
  ('features.project_record', '{"enabled":false}',
   'Project record (33-PROJECT-RECORD, PR-1): a project and its versioned estimate in a conversation; off until the founder turns it on')
ON CONFLICT (key) DO NOTHING;

UPDATE settings
   SET value = value || '{"project_create_per_day":10}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'project_create_per_day');

UPDATE settings
   SET value = value || '{"estimate_send_per_hour":6}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'estimate_send_per_hour');

UPDATE settings
   SET value = value || '{"project_nudge_per_day":1}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'project_nudge_per_day');
