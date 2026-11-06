-- 0035 Ideas feed order keys: Track C Part 14 (TC-14), phase TC14.3, J-23; D-TC-106, D-TC-107. Expand-only,
-- forward-only. Never edits 0017, 0021 or 0028.
--
-- The one feed and GET /ideas order photos by (is_main, pro_newest, published_at, idea_id), and the two
-- windows of the `ideas` view (0028) rank every eligible photo on every request (backlog C-BL-02). This
-- keeps those order keys, and nothing else, in a materialised view the worker refreshes (J-23). It holds
-- no personal data and no eligibility decision: the feed reads it only for the order and re-checks every
-- page row live against `ideas_eligible`, blocks and hides, so a removed, hidden, suspended or blocked
-- photo leaves at once. Only a newly published photo waits for the next refresh to appear.
--
-- Plain CREATE INDEX: the migrator runs each file in one transaction (0017), so CONCURRENTLY is refused.
-- Rollback: `ideas.feed_order.enabled` false (seed 027) returns today's query; the view can stay unused.

CREATE MATERIALIZED VIEW ideas_feed_order AS
SELECT i.idea_id, i.project_id, i.professional_id, i.is_main, i.pro_newest, i.published_at
  FROM ideas i;

-- Needed for REFRESH ... CONCURRENTLY, so readers are never blocked by a refresh.
CREATE UNIQUE INDEX ideas_feed_order_idea_uq ON ideas_feed_order (idea_id);
-- The feed's sort and keyset, newest first.
CREATE INDEX ideas_feed_order_sort_idx
  ON ideas_feed_order (is_main DESC, pro_newest DESC, published_at DESC, idea_id DESC);

-- A refresh needs ownership, so it runs as the migration owner; only the worker may call it.
CREATE FUNCTION refresh_ideas_feed_order() RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  REFRESH MATERIALIZED VIEW CONCURRENTLY ideas_feed_order
$$;
REVOKE ALL ON FUNCTION refresh_ideas_feed_order() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refresh_ideas_feed_order() TO tatva_worker;

GRANT SELECT ON ideas_feed_order TO tatva_app;
