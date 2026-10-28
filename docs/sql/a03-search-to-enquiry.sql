-- P15 saved SQL a03 (13 §4.2, P15 7.9): the homeowner search to enquiry funnel over the last 7 days
-- (people: a member by user id, a guest by anonymous id), the pair-level view-to-enquiry rate and the
-- sign-in wall loss. Guest views count only once linked (13 §3.2). Internal accounts are left out
-- (a00). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
recent AS (
  SELECT *, coalesce(user_id::text, 'g:' || anonymous_id::text) AS person
    FROM counted_events
   WHERE occurred_at > now() - interval '7 days'
),
pairs AS (
  SELECT DISTINCT v.user_id, v.props->>'professional_id' AS professional_id, v.occurred_at AS viewed
    FROM recent v
   WHERE v.name = 'profile_viewed' AND v.user_id IS NOT NULL
),
walls AS (
  SELECT s.props->>'client_session_id' AS sid,
         bool_or(v.id IS NOT NULL) AS reached
    FROM recent s
    LEFT JOIN recent v ON v.name = 'otp_verified' AND v.user_id IS NOT NULL
         AND v.occurred_at >= s.occurred_at AND v.occurred_at < s.occurred_at + interval '1 hour'
         AND v.user_id IN (SELECT user_id FROM recent WHERE props->>'client_session_id' = s.props->>'client_session_id')
   WHERE s.name = 'signup_started' AND s.props->>'source_screen_id' IN ('H-32', 'M-03', 'H-50')
   GROUP BY 1
)
SELECT (SELECT count(DISTINCT person) FROM recent WHERE name IN ('search_performed', 'category_opened')) AS looked,
       (SELECT count(DISTINCT person) FROM recent
         WHERE name IN ('search_performed', 'category_opened') AND (props->>'result_count')::int > 0) AS found,
       (SELECT count(DISTINCT person) FROM recent WHERE name = 'profile_viewed') AS viewed,
       (SELECT count(DISTINCT person) FROM recent
         WHERE name IN ('verification_facts_opened', 'portfolio_project_viewed')) AS checked_trust_or_work,
       (SELECT count(DISTINCT person) FROM recent WHERE name = 'enquiry_created') AS contacted,
       (SELECT count(*) FROM pairs) AS view_pairs,
       (SELECT count(*) FROM pairs p
         WHERE EXISTS (SELECT 1 FROM analytics_events e
                        WHERE e.name = 'enquiry_created' AND e.user_id = p.user_id
                          AND e.props->>'professional_id' = p.professional_id
                          AND e.occurred_at BETWEEN p.viewed AND p.viewed + interval '7 days')) AS pairs_with_enquiry,
       (SELECT count(*) FROM walls) AS sign_in_walls,
       (SELECT count(*) FROM walls WHERE NOT reached) AS walls_lost;
