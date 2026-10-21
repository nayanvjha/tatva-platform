-- Settings added in P8 (discovery). Idempotent; runs in every environment. No personal data, no secrets.
-- `discovery.launch`: a category is listed publicly (tiles, filter chips, suggestions, sitemap listing data) only
-- when it is active and has at least this many publicly visible professionals (MVP-D-085, default 1, PENDING
-- FOUNDER; D-P8-07). It never changes whether a professional is visible.
-- `discovery.timeouts`: statement timeout for discovery reads (DISCOVERY-017 rule 3, D-P8-13). 2000 ms is a
-- starting estimate, tuned after the k6 run in phase 3.10.
INSERT INTO settings (key, value, description) VALUES
  ('discovery.launch',   '{"min_public_per_category":1}',
   'MVP-D-085 launch category threshold (D-P8-07); default 1 until the founder decides'),
  ('discovery.timeouts', '{"statement_ms":2000}',
   'DISCOVERY-017 statement timeout for discovery reads (D-P8-13); starting estimate, tuned in phase 3.10')
ON CONFLICT (key) DO NOTHING;
