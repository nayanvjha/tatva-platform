-- MB-7 saved SQL (21/12 section 1 M-03): saves per idea opened, and saves per 100 tiles served.
-- Read-only. Tiles served come from `idea_impression` (one server row per feed page, `page_size`
-- tiles), never per client render.
WITH w AS (SELECT now() - interval '7 days' AS since)
SELECT
  (SELECT count(*) FROM analytics_events, w WHERE name = 'idea_opened' AND occurred_at > since)
    AS ideas_opened,
  (SELECT count(*) FROM analytics_events, w WHERE name = 'idea_saved' AND occurred_at > since)
    AS ideas_saved,
  (SELECT coalesce(sum((props->>'page_size')::int), 0) FROM analytics_events, w
    WHERE name = 'idea_impression' AND occurred_at > since)
    AS tiles_served,
  round(
    (SELECT count(*) FROM analytics_events, w WHERE name = 'idea_saved' AND occurred_at > since)::numeric
    / nullif((SELECT count(*) FROM analytics_events, w WHERE name = 'idea_opened' AND occurred_at > since), 0),
    3) AS saves_per_open,
  round(100.0 *
    (SELECT count(*) FROM analytics_events, w WHERE name = 'idea_saved' AND occurred_at > since)
    / nullif((SELECT sum((props->>'page_size')::int) FROM analytics_events, w
               WHERE name = 'idea_impression' AND occurred_at > since), 0),
    2) AS saves_per_100_tiles,
  (SELECT count(*) FILTER (WHERE (props->>'board_was_suggested')::boolean) FROM analytics_events, w
    WHERE name = 'idea_saved' AND occurred_at > since)
    AS saved_to_suggested_board;
