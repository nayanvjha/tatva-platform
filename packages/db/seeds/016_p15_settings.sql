-- Settings added in P15 (analytics, Part 7). Idempotent; runs in every environment. No personal data,
-- no secrets.
-- `analytics.retention`: analytics rows older than `months` are deleted, and the anonymous id of guest
-- rows never linked to an account is cleared after `guest_days` (13 section 6.3, ANALYTICS-013; C-15,
-- P15-PLAN D-P15-03, counsel to confirm).
INSERT INTO settings (key, value, description) VALUES
  ('analytics.retention', '{"months":13,"guest_days":30}',
   'P15 (ANALYTICS-013): delete analytics rows after months; clear unlinked guest anonymous ids after guest_days')
ON CONFLICT (key) DO NOTHING;
