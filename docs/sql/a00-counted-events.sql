-- P15 saved SQL a00 (ANALYTICS-014; P15 7.8 T09): the event rows every launch measure counts.
-- Rows written for the team's own accounts (settings `analytics.internal_user_ids`, a JSON array
-- of user ids that the founder fills on each environment, never guessed) and staff rows are left
-- out. Saved queries a01 to a08 start from these two CTEs. Read-only; no person is identified.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings
   WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.*
    FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
)
SELECT name, count(*) AS events, count(DISTINCT user_id) AS members
  FROM counted_events
 GROUP BY name
 ORDER BY name;
