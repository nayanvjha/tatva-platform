-- MB-7 saved SQL (21/12 section 1 M-07 for preference-filtered feeds): distinct professionals in
-- the first 40 tiles of the published order, for the whole feed and for each single-room scope a
-- preference can produce. Read-only. The order is the one FEED_ORDER (MB-4, prompt 08 section 7);
-- a preference only narrows the set, so the round-robin across professionals still holds.
WITH scopes AS (
  SELECT NULL::text AS room UNION ALL
  SELECT DISTINCT room_type::text FROM ideas WHERE room_type IS NOT NULL
), ranked AS (
  SELECT s.room, i.professional_id,
         row_number() OVER (PARTITION BY s.room
                            ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC,
                                     i.idea_id DESC) AS rn
    FROM scopes s
    JOIN ideas i ON s.room IS NULL OR i.room_type::text = s.room
)
SELECT coalesce(room, '(whole feed)')                       AS scope,
       count(*) FILTER (WHERE rn <= 40)                     AS tiles_in_first_40,
       count(DISTINCT professional_id) FILTER (WHERE rn <= 40) AS distinct_professionals
  FROM ranked
 GROUP BY room
 ORDER BY room NULLS FIRST;
