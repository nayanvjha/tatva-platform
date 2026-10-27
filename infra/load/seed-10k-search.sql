-- MB-5 search load data (prompt 06 MB-5-T09, T16). LOCAL ONLY, after seed-10k.sql and seed-10k-images.sql.
-- Gives every seeded project a search_text like the service composes (title, trade, area, room labels,
-- a few descriptive words), activates the five styles and tags about 40% of projects with one or two,
-- and opens the search and related buckets so the measurement is not rate limited.
BEGIN;
UPDATE styles SET status = 'active';

WITH words AS (
  SELECT ARRAY['warm','wooden','white','compact','modular','marble','oak','teak','cane','brass','minimal',
               'cosy','bright','open','storage','vastu','premium','budget','grey','olive'] AS w
)
UPDATE portfolio_projects pp
   SET search_text = lower(concat_ws(' ',
         pp.title, c.name, l.name,
         CASE pp.room_type WHEN 'living' THEN 'living room' WHEN 'pooja' THEN 'pooja room'
              WHEN 'master_bedroom' THEN 'master bedroom' WHEN 'kids_bedroom' THEN 'kids bedroom'
              ELSE replace(pp.room_type::text, '_', ' ') END,
         (SELECT w[1 + abs(hashtext(pp.id::text || 'a')) % 20] FROM words),
         (SELECT w[1 + abs(hashtext(pp.id::text || 'b')) % 20] FROM words),
         (SELECT w[1 + abs(hashtext(pp.id::text || 'c')) % 20] FROM words)))
  FROM categories c, (SELECT pp2.id, lo.name FROM portfolio_projects pp2 LEFT JOIN localities lo ON lo.id = pp2.locality_id) l
 WHERE c.id = pp.category_id AND l.id = pp.id;

INSERT INTO portfolio_project_styles (project_id, style_id)
SELECT pp.id, st.id
  FROM portfolio_projects pp
  JOIN styles st ON st.sort_order = 10 * (1 + abs(hashtext(pp.id::text)) % 5)
 WHERE abs(hashtext(pp.id::text || 's')) % 10 < 4
ON CONFLICT DO NOTHING;

UPDATE settings SET value = value || '{"ideas_search_guest_per_min":100000000,"ideas_search_member_per_min":100000000,"ideas_related_per_min":100000000}'::jsonb
 WHERE key = 'limits.rate';
COMMIT;
ANALYZE;
