-- MB-4 saved SQL (prompt 05 MB-4-T15; 21/12 section 1 M-06, M-07, M-10). Read-only. Run on any
-- database with the ideas view; on staging it measures real supply, on the load database the seed.
SET work_mem = '8MB';
WITH page AS (
  SELECT i.idea_id, i.file_id, i.professional_id, i.published_at,
         row_number() OVER (ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC) AS rank
    FROM ideas i
)
SELECT
  -- M-06 bytes: the w400 tiles of the first default page of 20 (JSON measured separately)
  (SELECT sum((f.variants_meta->'w400'->>'bytes')::int) FROM page p JOIN files f ON f.id = p.file_id WHERE p.rank <= 20) AS w400_bytes_first_20,
  -- M-07 diversity: distinct professionals among the first 40 tiles
  (SELECT count(DISTINCT professional_id) FROM page WHERE rank <= 40) AS distinct_pros_first_40,
  -- M-10 freshness: age of the newest eligible idea, and share of page 1 published within 30 days
  (SELECT now() - max(published_at) FROM ideas) AS newest_age,
  (SELECT round(100.0 * count(*) FILTER (WHERE published_at > now() - interval '30 days') / greatest(count(*), 1), 1)
     FROM page WHERE rank <= 20) AS page1_pct_within_30_days;
