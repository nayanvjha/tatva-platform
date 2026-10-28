-- P15 saved SQL a08 (13 §4.8, P15 7.9): supply density by primary category, against its target,
-- with the pipeline and the last 28 days of searches with no results beside it. A verified
-- professional is verified, not deleted, on an active account (13 §4.8). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
verified AS (
  SELECT pr.* FROM professionals pr JOIN users u ON u.id = pr.user_id
   WHERE pr.verification_status = 'verified' AND pr.deleted_at IS NULL AND u.status = 'active'
)
SELECT c.name AS category,
       (SELECT count(*) FROM verified v WHERE v.primary_category_id = c.id) AS verified,
       c.target_count,
       (SELECT count(*) FROM professionals p WHERE p.primary_category_id = c.id
           AND p.deleted_at IS NULL AND p.verification_status = 'pending') AS pending,
       (SELECT count(*) FROM counted_events e
         WHERE e.name = 'search_no_results' AND e.occurred_at > now() - interval '28 days'
           AND c.id::text IN (e.props->>'category_id', e.props->>'matched_category_id')) AS no_result_searches
  FROM categories c
 WHERE c.status = 'active'
 ORDER BY c.name;
