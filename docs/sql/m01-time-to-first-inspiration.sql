-- MB-7 saved SQL (prompt 08 MB-7-T11; 21/12 section 1 M-01): seconds from the first C-01 feed view
-- in a client session to the first idea opened or saved in the same session. Read-only. Client
-- events carry `client_session_id` in props (events.service); no person is identified.
WITH firsts AS (
  SELECT props->>'client_session_id' AS sid,
         min(occurred_at) FILTER (WHERE name = 'canvas_feed_viewed')        AS viewed,
         min(occurred_at) FILTER (WHERE name IN ('idea_opened', 'idea_saved')) AS acted
    FROM analytics_events
   WHERE source = 'client'
     AND name IN ('canvas_feed_viewed', 'idea_opened', 'idea_saved')
     AND occurred_at > now() - interval '28 days'
     AND props ? 'client_session_id'
   GROUP BY 1
)
SELECT count(*)                                                       AS sessions_with_feed,
       count(*) FILTER (WHERE acted >= viewed)                        AS sessions_with_action,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM acted - viewed))
               FILTER (WHERE acted >= viewed)::numeric, 1)            AS median_seconds,
       round(percentile_cont(0.75) WITHIN GROUP (ORDER BY extract(epoch FROM acted - viewed))
               FILTER (WHERE acted >= viewed)::numeric, 1)            AS p75_seconds
  FROM firsts
 WHERE viewed IS NOT NULL;
