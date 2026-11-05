-- Content library settings (Track C Part 3, TC-3; D-TC-45, D-TC-51, D-TC-54). Idempotent; runs in every
-- environment; no personal data, no secrets. Numbered 023 as reserved for this Part (RESERVATIONS.md).
-- `library.min_long_edge` (CP-18) and the import cap are PROPOSED values for the founder to review (TC3-Q5).
-- `limits.rate.library_import_per_hour` (J-36 pace): 1 run an hour is an estimate chosen for a human-scale
-- pace, PROPOSED, not measured.
INSERT INTO settings (key, value, description) VALUES
  ('library.min_long_edge', '{"feed":1200,"editorial":1600}',
   'Library images: minimum long edge in px; editorial content uses "editorial", every other kind "feed" (CP-18) [PROPOSED]'),
  ('library.import', '{"max_per_run":20}',
   'Library import job J-36: most items stored per run (the dry run''s own example cap) [PROPOSED]'),
  ('library.two_person', '{"enabled":false}',
   'Library publish and remove need a second staff member or a super admin when on (CP-14); off until a second staff member exists')
ON CONFLICT (key) DO NOTHING;
UPDATE settings SET value = value || '{"library_import_per_hour":1}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'library_import_per_hour');
