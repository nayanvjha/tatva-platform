-- Seed 047 (BF-131 running DS-058). Three switches, all off, and the quote limits, PROPOSED values
-- (estimates): compare up to four quotes, link up to twenty quotes per plan. No rate row is
-- seeded here or anywhere: rates come only from staff entering a published source (SD-12 B).
-- `features.plan_estimates`: the estimate reads (cards and plan bands).
-- `features.plan_estimates_display`: members may see rupee bands; stays off until the source's
--   written display permission and counsel's reading are recorded in the SD-12 file (D-DS-071).
-- `features.plan_quotes`: vendor quote links, compare and acceptance (hidden on the web until
--   SD-01 and BF-140, BF-131 requirement 7).
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_estimates', '{"enabled":false}',
   'Plan Studio estimate reads (DS-058): off until the founder asks'),
  ('features.plan_estimates_display', '{"enabled":false}',
   'Members see rupee estimate bands (DS-058, D-DS-071): off until the rate source''s written permission is recorded'),
  ('features.plan_quotes', '{"enabled":false}',
   'Plan Studio vendor quote links, compare and acceptance (DS-058): off until the founder asks'),
  ('limits.plan_quotes', '{"compare_max":4,"links_per_plan":20}',
   'Vendor quote limits (PROPOSED, DS-058): quotes in one compare, live links per plan')
ON CONFLICT (key) DO NOTHING;

-- Rate card reads (PROPOSED, estimate): public reads per IP per minute. Key inside `limits.rate`,
-- added only if absent.
UPDATE settings
   SET value = value || '{"rate_card_read_per_ip_min":60}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'rate_card_read_per_ip_min');
