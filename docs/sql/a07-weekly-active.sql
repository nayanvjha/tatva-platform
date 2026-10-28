-- P15 saved SQL a07 (13 §4.7, P15 7.9): weekly active members by role for the last 12 ISO weeks,
-- from member events only, minus 13 §4.7's passive list. Canvas, Ideas and Boards actions count
-- (D-P15-11, REVIEW). A dual-role member active in both roles counts once in each. Internal
-- accounts are left out (a00). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
)
SELECT date_trunc('week', occurred_at)::date AS week,
       role,
       count(DISTINCT user_id) AS weekly_active
  FROM counted_events
 WHERE actor_type = 'user' AND user_id IS NOT NULL AND role IS NOT NULL
   AND name NOT IN ('logout', 'notification_pref_changed', 'push_permission_prompted',
                    'push_permission_result', 'error_shown', 'deletion_requested',
                    'deletion_cancelled', 'data_export_requested', 'consent_recorded')
   AND occurred_at > now() - interval '12 weeks'
 GROUP BY 1, 2
 ORDER BY 1, 2;
