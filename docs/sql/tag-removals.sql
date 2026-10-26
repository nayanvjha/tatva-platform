-- MB-6 saved SQL (prompt 07 MB-6-T15): staff tag removals per week (OD-11 default). Read-only.
-- One row per ISO week (India time) for the last 12 weeks, with the most removed tag that week.
WITH removals AS (
  SELECT date_trunc('week', created_at AT TIME ZONE 'Asia/Kolkata')::date AS week,
         before ->> 'tag_name' AS tag_name
    FROM audit_log
   WHERE action = 'tag.remove'
     AND created_at > now() - interval '12 weeks'
), ranked AS (
  SELECT week, tag_name, count(*) AS n,
         row_number() OVER (PARTITION BY week ORDER BY count(*) DESC, tag_name) AS rk
    FROM removals GROUP BY week, tag_name
)
SELECT r.week,
       (SELECT count(*) FROM removals x WHERE x.week = r.week) AS removals,
       r.tag_name AS most_removed_tag,
       r.n        AS most_removed_count
  FROM ranked r
 WHERE r.rk = 1
 ORDER BY r.week DESC;
