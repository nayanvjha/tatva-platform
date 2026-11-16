-- Seed 042 (BF-081 running DS-008, SD-01 option B decided 16 Nov 2026). Member sign-in on the web
-- for the Plan Studio only. `features.web_member_signin` is off in every environment until the
-- founder asks; with it off the web sign-in routes answer 404. The per-IP limit on web verify is
-- PROPOSED (30 an hour). No SMS is sent by this seed or by any route while the switch is off.
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.web_member_signin', '{"enabled":false}',
   'Plan Studio web sign-in with phone and code (DS-008, SD-01 option B); off until the founder asks')
ON CONFLICT (key) DO NOTHING;

-- L-WEB-VERIFY bucket: a key inside `limits.rate`, added only if absent.
UPDATE settings
   SET value = value || '{"web_verify_per_ip_hour":30}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'web_verify_per_ip_hour');
