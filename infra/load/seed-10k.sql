-- P8.5-02 load seed (DISCOVERY-017, PERF-02): 10,000 verified professionals with realistic
-- trades, areas and one published project each, for a LOCAL THROWAWAY database only. Never run
-- this against staging or production. Names are built from word lists; phones are a fake
-- +91 70000 range that no test number uses.
BEGIN;

CREATE TEMP TABLE w_first(i int, w text);
INSERT INTO w_first SELECT row_number() OVER (), w FROM unnest(ARRAY[
  'Kavya','Rohit','Neha','Imran','Farah','Anil','Meera','Suresh','Ravi','Pooja','Arjun','Divya',
  'Vikram','Sana','Karan','Ishita','Manoj','Rekha','Aditya','Nisha','Gurpreet','Lakshmi','Deepak','Zoya'
]) AS w;
CREATE TEMP TABLE w_last(i int, w text);
INSERT INTO w_last SELECT row_number() OVER (), w FROM unnest(ARRAY[
  'Rao','Bansal','Bhatia','Qureshi','Siddiqui','Yadav','Krishnan','Sharma','Singh','Gupta','Mehta',
  'Kapoor','Sethi','Sandhu','Malhotra','Verma','Iyer','Khan','Joshi','Nair','Chopra','Das'
]) AS w;
CREATE TEMP TABLE w_biz(i int, w text);
INSERT INTO w_biz SELECT row_number() OVER (), w FROM unnest(ARRAY[
  'Design Studio','Interiors','Woodworks','Modular','Build Works','Joinery','Spaces','Homes',
  'Electricals','Plumbing Co','Paints','Lighting House','Stone Works','Ceilings'
]) AS w;
CREATE TEMP TABLE cats AS SELECT id, row_number() OVER (ORDER BY sort_order) AS i FROM categories WHERE status = 'active';
CREATE TEMP TABLE locs AS SELECT id, row_number() OVER (ORDER BY sort_order) AS i FROM localities WHERE active;

CREATE TEMP TABLE seed AS
SELECT n,
       gen_random_uuid() AS user_id,
       gen_random_uuid() AS pro_id,
       gen_random_uuid() AS file_id,
       gen_random_uuid() AS project_id,
       (SELECT w FROM w_first WHERE i = 1 + (n * 7) % 24) || ' ' ||
       (SELECT w FROM w_last WHERE i = 1 + (n * 11) % 22) AS name,
       (SELECT w FROM w_last WHERE i = 1 + (n * 13) % 22) || ' ' ||
       (SELECT w FROM w_biz WHERE i = 1 + (n * 5) % 14) AS business,
       (SELECT id FROM cats WHERE i = 1 + (n * 3) % (SELECT count(*) FROM cats)) AS category_id,
       now() - ((n % 400) || ' days')::interval AS published_at
  FROM generate_series(1, 10000) AS n;

INSERT INTO users (id, phone, name, status, active_role)
SELECT user_id, '+9170000' || lpad(n::text, 5, '0'), name, 'active', 'professional'
  FROM seed;

INSERT INTO professionals (id, user_id, slug, display_name, business_name, primary_category_id,
                           verification_status, verified_at, years_experience,
                           last_portfolio_published_at, profile_missing_items)
SELECT pro_id, user_id, 'load-pro-' || n, name, business, category_id, 'verified', now() - interval '30 days',
       1 + n % 30, published_at, CASE WHEN n % 4 = 0 THEN '{bio}'::text[] ELSE '{}'::text[] END
  FROM seed;

-- Verification checks the Council of Architecture for trades that need it (MVP-D-059), so every
-- verified professional in such a trade carries the check, as real data would (D-P8-67).
UPDATE professionals pr SET coa_checked_at = pr.verified_at
  FROM categories c
 WHERE c.id = pr.primary_category_id AND c.requires_registration IS NOT NULL
   AND pr.slug LIKE 'load-pro-%';

INSERT INTO professional_localities (professional_id, locality_id)
SELECT DISTINCT s.pro_id, l.id
  FROM seed s
  JOIN locs l ON l.i IN (1 + (s.n * 17) % (SELECT count(*) FROM locs),
                         1 + (s.n * 19) % (SELECT count(*) FROM locs),
                         1 + (s.n * 23) % (SELECT count(*) FROM locs));

INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                   moderation_status, variants, variants_meta)
SELECT file_id, user_id, 'portfolio', 'files/' || file_id || '/original.jpg', 'image/jpeg', 400000, 'clean',
       true, 'approved',
       jsonb_build_object('display', 'files/' || file_id || '/display.jpg', 'thumb', 'files/' || file_id || '/thumb.jpg'),
       jsonb_build_object('display', jsonb_build_object('w', 2048, 'h', 1536, 'bytes', 300000))
  FROM seed;

INSERT INTO portfolio_projects (id, professional_id, title, category_id, status, rights_confirmed_at, published_at)
SELECT project_id, pro_id, business || ' kitchen', category_id, 'published', published_at, published_at FROM seed;

INSERT INTO portfolio_images (project_id, file_id) SELECT project_id, file_id FROM seed;

-- No rate limit gets in the way of the measurement.
UPDATE settings SET value = jsonb_set(value, '{search_per_ip_min}', '100000000') WHERE key = 'limits.rate';
UPDATE settings SET value = jsonb_set(value, '{public_default_per_ip_min}', '100000000') WHERE key = 'limits.rate';

COMMIT;
ANALYZE;
