-- MB-4 extension of seed-10k.sql (run it after that file): 0 to 5 more photos per seeded project, so
-- every project has 1 to 6, rooms spread over the 13 values on the project and on some photos, the
-- WebP rungs and their sizes recorded as MB-2 would, and the Ideas switch and buckets opened for the
-- measurement. Local only: never point this at staging or production.
BEGIN;

UPDATE files f
   SET variants = f.variants || jsonb_build_object('w400', 'files/' || f.id || '/w400.webp', 'w800', 'files/' || f.id || '/w800.webp'),
       variants_meta = f.variants_meta || jsonb_build_object(
         'w400', jsonb_build_object('w', 400, 'h', 300, 'bytes', 22000 + (abs(hashtext(f.id::text)) % 18000)),
         'w800', jsonb_build_object('w', 800, 'h', 600, 'bytes', 70000 + (abs(hashtext(f.id::text)) % 40000)))
 WHERE f.storage_key LIKE 'files/%/original.jpg' AND f.owner_user_id IN (SELECT user_id FROM professionals WHERE slug LIKE 'load-pro-%');

UPDATE portfolio_projects pp
   SET room_type = (ARRAY['living','bedroom','master_bedroom','kids_bedroom','kitchen','dining','bathroom',
                          'balcony','study','pooja','foyer','utility','other']::room_type[])[1 + (abs(hashtext(pp.id::text)) % 13)]
 WHERE pp.professional_id IN (SELECT id FROM professionals WHERE slug LIKE 'load-pro-%');

CREATE TEMP TABLE extra AS
SELECT pp.id AS project_id, pr.user_id, g AS k, gen_random_uuid() AS file_id
  FROM portfolio_projects pp
  JOIN professionals pr ON pr.id = pp.professional_id
  CROSS JOIN LATERAL generate_series(1, abs(hashtext(pp.id::text)) % 6) AS g
 WHERE pr.slug LIKE 'load-pro-%';

INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                   moderation_status, variants, variants_meta)
SELECT file_id, user_id, 'portfolio', 'files/' || file_id || '/original.jpg', 'image/jpeg', 400000, 'clean', true, 'approved',
       jsonb_build_object('display', 'files/' || file_id || '/display.jpg', 'thumb', 'files/' || file_id || '/thumb.jpg',
                          'w400', 'files/' || file_id || '/w400.webp', 'w800', 'files/' || file_id || '/w800.webp'),
       jsonb_build_object('display', jsonb_build_object('w', 2048, 'h', 1536, 'bytes', 300000),
                          'w400', jsonb_build_object('w', 400, 'h', 300, 'bytes', 22000 + (abs(hashtext(file_id::text)) % 18000)),
                          'w800', jsonb_build_object('w', 800, 'h', 600, 'bytes', 70000 + (abs(hashtext(file_id::text)) % 40000)))
  FROM extra;

INSERT INTO portfolio_images (project_id, file_id, sort_order, room_type)
SELECT project_id, file_id, k,
       CASE WHEN k % 3 = 0 THEN (ARRAY['living','bedroom','kitchen','dining','bathroom']::room_type[])[1 + k % 5] END
  FROM extra;

UPDATE settings SET value = '{"enabled":true}' WHERE key = 'features.canvas';
UPDATE settings SET value = value || '{"ideas_guest_per_ip_min":100000000,"ideas_member_per_min":100000000,"ideas_detail_per_min":100000000}'::jsonb
 WHERE key = 'limits.rate';

COMMIT;
ANALYZE;
