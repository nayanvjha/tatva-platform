-- Detail page (Track C Part 5, TC-5b; D-TC-80, D-TC-86, D-TC-88). Idempotent; runs in every environment;
-- no personal data, no secrets. Numbered 025 as reserved (RESERVATIONS.md). Strings are PROPOSED for counsel.
INSERT INTO settings (key, value, description) VALUES
  ('studio.rights_line',
   '{"enabled":false,"licensed":"Licensed to Tatva","portfolio":"Shared by the professional under the Tatva portfolio terms"}',
   'ST-02 rights line under the attribution [COUNSEL]: off until counsel confirms the wording (TC5-Q1) [PROPOSED]')
ON CONFLICT (key) DO NOTHING;
-- "From {first}" on ST-02: other designs by the same professional, at most 6 [PROPOSED]. A staged value is kept.
UPDATE settings SET value = value || '{"same_maker_limit":6}'::jsonb
 WHERE key = 'studio.feed' AND NOT (value ? 'same_maker_limit');
