-- P15 saved SQL a02 (13 §4.2, P15 7.9): search success, no-result and unmatched-query rates per ISO
-- week for the last 12 weeks, members and guests together. The text is never stored, only its length
-- (13 §1.3). Internal accounts are left out (a00). Read-only.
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
       count(*) FILTER (WHERE name = 'search_performed') AS searches,
       count(*) FILTER (WHERE name = 'search_performed' AND (props->>'result_count')::int > 0) AS found,
       count(*) FILTER (WHERE name = 'search_no_results') AS no_results,
       round(count(*) FILTER (WHERE name = 'search_performed' AND (props->>'result_count')::int > 0)::numeric
             / nullif(count(*) FILTER (WHERE name = 'search_performed'), 0), 3) AS success_rate,
       round(count(*) FILTER (WHERE name = 'search_performed' AND props->>'matched_kind' = 'none'
                              AND (props->>'query_length')::int > 0)::numeric
             / nullif(count(*) FILTER (WHERE name = 'search_performed' AND (props->>'query_length')::int > 0), 0), 3)
         AS unmatched_query_rate
  FROM counted_events
 WHERE name IN ('search_performed', 'search_no_results')
   AND occurred_at > now() - interval '12 weeks'
 GROUP BY 1
 ORDER BY 1;
