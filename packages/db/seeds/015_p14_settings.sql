-- Settings added in P14 (admin operations, Part 7). Idempotent; runs in every environment. No personal
-- data, no secrets.
-- `moderation.sla_hours`: a report older than this is "past SLA" on ADM-02 and ADM-21 (12 section 8.4,
-- "Report queue oldest age: over 24 h"; P14-PLAN D-P14-11).
INSERT INTO settings (key, value, description) VALUES
  ('moderation.sla_hours', '24',
   'P14 (12 section 8.4): reports older than this many hours are past SLA on Today and the reports queue')
ON CONFLICT (key) DO NOTHING;
