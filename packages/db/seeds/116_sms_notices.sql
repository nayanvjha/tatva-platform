-- Seed 116 (Scenario 2 W4.06 SMS notices, 4 Dec 2026). Idempotent; runs in every environment. No
-- personal data, no secrets, no provider credentials and no DLT template ids (those live in env only:
-- MSG91_AUTH_KEY and MSG91_NOTICE_TEMPLATES).
-- * notifications.channels gains an `sms` part beside W4.05's `email` (merged only when missing):
--   `codes` null means every code in SMS_CODES in @tatva/core (a list only narrows it, never adds a
--   code), and the wait before an SMS goes, so a person active in the app reads the notice there
--   first. The wait is an estimate (D-S2-4605).
-- * limits.rate.sms_notice_per_day: notice SMS one person may get in 24 hours (estimate, D-S2-4605).
-- * limits.rate.sms_notice_per_job_day: notice SMS about one job (a project, or a plan for a site
--   visit) across all its people in 24 hours (estimate, D-S2-4605). The worker suppresses the rest
--   with `cap_reached`.
-- * limits.rate.sms_status_webhook_per_ip_min: delivery reports one provider address may post in a
--   minute (estimate; high, since every report comes from a few MSG91 addresses).
UPDATE settings
   SET value = value || '{"sms":{"codes":null,"send_delay_min":15}}'::jsonb
 WHERE key = 'notifications.channels' AND NOT (value ? 'sms');

UPDATE settings
   SET value = value || '{"sms_notice_per_day":3}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'sms_notice_per_day');

UPDATE settings
   SET value = value || '{"sms_notice_per_job_day":4}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'sms_notice_per_job_day');

UPDATE settings
   SET value = value || '{"sms_status_webhook_per_ip_min":600}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'sms_status_webhook_per_ip_min');
