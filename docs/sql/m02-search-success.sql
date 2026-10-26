-- MB-7 saved SQL (21/12 section 1 M-02): Ideas searches followed within 2 minutes by an idea
-- opened from search, and the share of searches with no results. Read-only. The search text is
-- never stored: `ideas_search_results` (server) carries counts only, `idea_opened` carries `from`.
WITH searches AS (
  SELECT event_id, user_id, occurred_at, (props->>'result_count')::int AS result_count
    FROM analytics_events
   WHERE name = 'ideas_search_results' AND occurred_at > now() - interval '28 days'
)
SELECT count(*)                                              AS searches,
       count(*) FILTER (WHERE result_count = 0)              AS zero_results,
       round(100.0 * count(*) FILTER (WHERE result_count = 0) / nullif(count(*), 0), 1)
                                                             AS zero_results_pct,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM analytics_events o
          WHERE o.name = 'idea_opened' AND o.props->>'from' = 'search'
            AND o.user_id = s.user_id
            AND o.occurred_at BETWEEN s.occurred_at AND s.occurred_at + interval '2 minutes'))
                                                             AS followed_by_open
  FROM searches s;
-- Guests' rows have no user id, so a guest search is counted but never matched to an open.
