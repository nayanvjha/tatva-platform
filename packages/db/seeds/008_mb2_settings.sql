-- Settings added in MB-2 (visual foundation). Idempotent; runs in every environment. No personal data, no secrets.
-- `features.canvas` and `features.boards`: Amendment A switches in the `features.portfolio` object pattern, off
-- until MB-3 and MB-4 turn them on (GET /app/flags, D-MB2-03).
-- `media.features`: the new J-12 steps (WebP rungs, thumbhash, pHash, colours) and the J-33 backfill pace.
-- `media.public_delivery`: OD-04 option A, stream approved public derivatives; `redirect` restores P8's 302.
-- `media.phash_hamming_max`: near-duplicate threshold in bits, 8 is an ASSUMPTION to replace after MB-6 data.
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas',          '{"enabled":false}',
   'MB-2 (AM-013): Ideas feed and search; off until MB-4'),
  ('features.boards',          '{"enabled":false}',
   'MB-2 (AM-013): boards and sharing; off until MB-3'),
  ('media.features',           '{"enabled":true,"backfill_batch":200,"backfill_per_minute":300}',
   'MB-2 (AM-020, AM-021): J-12 feature steps on; J-33 backfill batch and per-minute pace'),
  ('media.public_delivery',    '{"mode":"stream","legacy_302_for":["display","thumb"]}',
   'MB-2 (AM-023, OD-04 option A, D-MB2-08): stream approved public derivatives; display and thumb keep the 302'),
  ('media.phash_hamming_max',  '8',
   'MB-2 (D-MB2-06): pHash near-duplicate threshold in bits; ASSUMPTION, revisit with MB-6 data')
ON CONFLICT (key) DO NOTHING;

-- L-30 style bucket for the streamed public images (D-MB2-09): a key inside `limits.rate`, added only if absent.
UPDATE settings
   SET value = value || '{"public_images_per_ip_min":600}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'public_images_per_ip_min');
