-- Member controls (Track C Part 6a, TC-6a; D-TC-93, D-TC-96). Idempotent; runs in every environment; no
-- personal data, no secrets. Numbered 026 as reserved (RESERVATIONS.md). Every number is PROPOSED, not measured.
-- `features.community` is seeded by 022 already, so it is not repeated here.
INSERT INTO settings (key, value, description) VALUES
  ('limits.interests', '{"materials":5,"colour_families":5}',
   'ST-05 Interests: the most materials and colour families a member may choose [PROPOSED]')
ON CONFLICT (key) DO NOTHING;
-- "Not for me" and its undo: 60 a minute per member [PROPOSED]. A staged value is kept.
UPDATE settings SET value = value || '{"studio_hide_per_min":60}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'studio_hide_per_min');
