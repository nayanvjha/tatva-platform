-- MB-6 saved SQL (prompt 07 MB-6-T15; 21/12 M-08 duplicate rate). Read-only.
-- Share of approved and waiting images in the last 30 days that match another owner's image:
-- exact (same sha256) or near (pHash Hamming distance within media.phash_hamming_max, default 8).
-- The threshold is the placeholder in D-MB6-03 until it is measured on the evaluation set.
WITH params AS (
  SELECT coalesce((SELECT (value #>> '{}')::int FROM settings WHERE key = 'media.phash_hamming_max'), 8) AS hmax
), recent AS (
  SELECT f.id, f.owner_user_id, f.sha256, f.phash
    FROM files f
   WHERE f.purpose IN ('cover', 'portfolio')
     AND f.moderation_status IN ('pending', 'flagged', 'approved')
     AND f.created_at > now() - interval '30 days'
), matched AS (
  SELECT r.id,
         EXISTS (SELECT 1 FROM files o
                  WHERE o.sha256 = r.sha256 AND o.owner_user_id <> r.owner_user_id AND o.id <> r.id) AS exact,
         EXISTS (SELECT 1 FROM files o, params p
                  WHERE r.phash IS NOT NULL AND o.phash IS NOT NULL
                    AND o.owner_user_id <> r.owner_user_id AND o.id <> r.id
                    AND bit_count((o.phash # r.phash)::bit(64)) <= p.hmax) AS near
    FROM recent r
)
SELECT count(*)                                          AS images_30d,
       count(*) FILTER (WHERE exact)                     AS exact_duplicates,
       count(*) FILTER (WHERE near AND NOT exact)        AS near_duplicates,
       round(100.0 * count(*) FILTER (WHERE exact OR near) / greatest(count(*), 1), 2) AS duplicate_rate_pct
  FROM matched;
