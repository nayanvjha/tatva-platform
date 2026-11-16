-- Seed 044 (BF-092 running DS-032). The catalogue switch, off, and the staff import limits,
-- PROPOSED values: 2,000 rows and 2 MiB per file, and the short list of city slugs a price or
-- availability row may name (no cities table exists; `localities` holds Gurugram only).
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_catalogue', '{"enabled":false}',
   'Plan Studio catalogue reads (DS-032): off until the founder asks'),
  ('limits.catalogue_import',
   '{"max_rows":2000,"max_bytes":2097152,"cities":["gurugram","delhi","noida","faridabad","ghaziabad","bengaluru","mumbai","pune","hyderabad","chennai","kolkata","ahmedabad","jaipur","lucknow","chandigarh"]}',
   'Staff catalogue import (PROPOSED, DS-032): rows and bytes per file, and the accepted city slugs')
ON CONFLICT (key) DO NOTHING;

-- Catalogue buckets (PROPOSED, estimates): public reads per IP per minute, staff imports per hour.
-- Keys inside `limits.rate`, added only if absent.
UPDATE settings
   SET value = value || '{"catalogue_read_per_ip_min":120,"catalogue_import_per_hour":10}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'catalogue_read_per_ip_min');
