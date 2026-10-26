-- MB-6 saved SQL (prompt 07 MB-6-T15): Ideas exclusions by reason category. Read-only.
-- Staff reasons are free text (audit_log.reason), so the category is a keyword match; anything
-- unmatched is "other". Counts every exclude and include in the last 90 days, plus what is
-- excluded right now.
WITH events AS (
  SELECT action, created_at,
         CASE
           WHEN reason ~* '(dup|copy|same photo)'                 THEN 'duplicate'
           WHEN reason ~* '(right|licen|copyright|owner)'         THEN 'rights'
           WHEN reason ~* '(blur|dark|quality|low res|crop)'      THEN 'quality'
           WHEN reason ~* '(person|people|face|child|privacy)'    THEN 'people or privacy'
           WHEN reason ~* '(not interior|exterior|off.?topic|irrelevant)' THEN 'off topic'
           ELSE 'other'
         END AS category
    FROM audit_log
   WHERE action IN ('ideas.exclude', 'ideas.include')
     AND created_at > now() - interval '90 days'
)
SELECT category,
       count(*) FILTER (WHERE action = 'ideas.exclude') AS excluded_90d,
       count(*) FILTER (WHERE action = 'ideas.include') AS included_90d
  FROM events
 GROUP BY category
UNION ALL
SELECT 'currently excluded', count(*), NULL
  FROM portfolio_images WHERE ideas_excluded_at IS NOT NULL
 ORDER BY 1;
