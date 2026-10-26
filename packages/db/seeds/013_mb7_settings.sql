-- Settings added in MB-7 (preferences and measuring). Idempotent; runs in every environment. No personal data,
-- no secrets.
-- `features.canvas_prefs`: the preference picker and the soft filter on C-01; off until the TestFlight walk.
-- `ideas.prefs_min_first_page`: below this many photos on page 1 the filtered feed widens to everything
-- (PROPOSED 12, D-MB7-04).
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_prefs',      '{"enabled":false}',
   'MB-7 (prompt 08 section 15): Ideas preferences picker and soft filter; off until the TestFlight walk passes'),
  ('ideas.prefs_min_first_page', '12',
   'MB-7 (prompt 08 section 5.2): a filtered first page below this widens to the whole feed; PROPOSED')
ON CONFLICT (key) DO NOTHING;
