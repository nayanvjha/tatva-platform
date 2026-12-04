-- Seed 115 (Scenario 2 W4.05 email notices, 4 Dec 2026; shared with W4.06). Idempotent; runs in every
-- environment. No personal data, no secrets, no provider credentials (those live in env only).
-- * notifications.channels: per channel, the staff narrowing of the code list (`codes`: null means
--   every code in EMAIL_CODES in @tatva/core; a list can only narrow it, never add a code), the wait
--   before a notice email goes (so a person active in the app reads it there first) and how long a
--   verification code lives. Both times are estimates (D-S2-4505), to be tuned after the founder
--   check that D-RM-10 unlocks.
-- * limits.rate.email_notice_per_day: notice emails one person may get in 24 hours (estimate,
--   D-S2-4505); the worker suppresses the rest with `cap_reached`. Merged only when missing.
-- * limits.rate.email_verify_per_hour: wrong or right verification codes one person may try in an
--   hour (estimate). `email_verify_request_per_24h` (seed 001, 08 section 1.13) caps the mails.
INSERT INTO settings (key, value, description) VALUES
  ('notifications.channels', '{"email":{"codes":null,"send_delay_min":60,"verify_token_hours":24}}',
   'W4.05: email notice codes (null = all of EMAIL_CODES; a list only narrows), send delay and verification code life; the times are estimates (D-S2-4505)')
ON CONFLICT (key) DO NOTHING;

UPDATE settings
   SET value = value || '{"email_notice_per_day":10}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'email_notice_per_day');

UPDATE settings
   SET value = value || '{"email_verify_per_hour":10}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'email_verify_per_hour');
