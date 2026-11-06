-- TC4.6 Studio find load data. LOCAL ONLY, in a throwaway database, after seed-10k.sql,
-- seed-10k-images.sql and seed-10k-search.sql. Publishes 2,000 Studio designs over the first 2,000
-- eligible ideas by id, ten per active category in turn (the TC2.1 method), fills their search text,
-- adds a fixture set of file_tags (material and colour family; confirmed, professional and
-- model_suggested rows) and file_colour_families rows on the eligible photos' files, turns
-- features.studio and features.studio_facets on and opens the Studio buckets.
BEGIN;

WITH cats AS (
  SELECT id, row_number() OVER (ORDER BY sort_order) - 1 AS n, count(*) OVER () AS total
    FROM studio_categories WHERE status = 'active'
), ideas AS (
  SELECT idea_id, row_number() OVER (ORDER BY idea_id) - 1 AS n
    FROM ideas_eligible ORDER BY idea_id LIMIT 2000
)
INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, status, published_at)
SELECT 'idea', i.idea_id, c.id, 'Load design ' || i.n, 'A seeded design for the load run',
       'published', now() - make_interval(mins => i.n::int)
  FROM ideas i JOIN cats c ON c.n = (i.n / 10) % c.total;

UPDATE studio_designs SET search_text = coalesce(studio_search_text(id), '') WHERE source_kind = 'idea';

-- Material tags: about 40% of eligible files get one confirmed or professional row, about 20% a
-- model_suggested row (never visible), from the 12 materials.
WITH m AS (SELECT id, row_number() OVER (ORDER BY sort_order, slug) - 1 AS n FROM tags
            WHERE kind = 'material' AND status = 'active'),
     f AS (SELECT DISTINCT file_id FROM ideas_eligible)
INSERT INTO file_tags (file_id, tag_id, source, confidence)
SELECT f.file_id, m.id,
       CASE WHEN abs(hashtext(f.file_id::text || 'mt')) % 10 < 4
            THEN (CASE WHEN abs(hashtext(f.file_id::text || 'ms')) % 2 = 0 THEN 'confirmed' ELSE 'professional' END)::tag_source
            ELSE 'model_suggested'::tag_source END,
       CASE WHEN abs(hashtext(f.file_id::text || 'mt')) % 10 < 4 THEN NULL ELSE 0.7 END
  FROM f JOIN m ON m.n = abs(hashtext(f.file_id::text || 'm')) % 12
 WHERE abs(hashtext(f.file_id::text || 'mt')) % 10 < 6
ON CONFLICT DO NOTHING;

-- Colour family tags: about 30% of eligible files get one confirmed row, from the 11 families.
WITH cf AS (SELECT id, row_number() OVER (ORDER BY sort_order, slug) - 1 AS n FROM tags
             WHERE kind = 'colour_family' AND status = 'active'),
     f AS (SELECT DISTINCT file_id FROM ideas_eligible)
INSERT INTO file_tags (file_id, tag_id, source)
SELECT f.file_id, cf.id, 'confirmed'
  FROM f JOIN cf ON cf.n = abs(hashtext(f.file_id::text || 'c')) % 11
 WHERE abs(hashtext(f.file_id::text || 'ct')) % 10 < 3
ON CONFLICT DO NOTHING;

-- Measured colour families: about 60% of eligible files get two families, shares 0.55 and 0.30.
WITH cf AS (SELECT id, row_number() OVER (ORDER BY sort_order, slug) - 1 AS n FROM tags
             WHERE kind = 'colour_family' AND status = 'active'),
     f AS (SELECT DISTINCT file_id FROM ideas_eligible)
INSERT INTO file_colour_families (file_id, tag_id, share)
SELECT f.file_id, cf.id, CASE WHEN k = 0 THEN 0.55 ELSE 0.30 END
  FROM f CROSS JOIN generate_series(0, 1) k
  JOIN cf ON cf.n = (abs(hashtext(f.file_id::text || 'd')) + 5 * k) % 11
 WHERE abs(hashtext(f.file_id::text || 'dt')) % 10 < 6
ON CONFLICT DO NOTHING;

UPDATE settings SET value = '{"enabled":true}' WHERE key IN ('features.studio', 'features.studio_facets');
UPDATE settings SET value = value || '{"studio_guest_per_ip_min":100000000,"studio_member_per_min":100000000,"studio_detail_per_min":100000000,"studio_suggest_member_per_min":100000000,"studio_suggest_guest_per_ip_min":100000000}'::jsonb
 WHERE key = 'limits.rate';
COMMIT;
ANALYZE;
