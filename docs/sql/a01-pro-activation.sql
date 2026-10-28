-- P15 saved SQL a01 (13 §4.1, P15 7.9): the professional activation funnel for professionals who
-- joined in the last 90 days, each step counted within 30 days of joining (both [PROPOSED] windows;
-- change the intervals to read another period). Steps follow 13 §4.1; a person counts at a step
-- only after the step before it. Internal accounts are left out (a00). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
joined AS (
  SELECT user_id, min(occurred_at) AS t1
    FROM counted_events
   WHERE name = 'role_selected' AND props->>'role' = 'professional'
     AND occurred_at > now() - interval '90 days'
   GROUP BY user_id
),
firsts AS (
  SELECT j.user_id, j.t1,
         min(e.occurred_at) FILTER (WHERE e.name = 'pro_onboarding_step_completed' AND e.props->>'step' = 'category') AS t2,
         min(e.occurred_at) FILTER (WHERE e.name = 'profile_completed') AS t3,
         min(e.occurred_at) FILTER (WHERE e.name = 'portfolio_published' AND (e.props->>'is_first_published')::boolean) AS t4,
         min(e.occurred_at) FILTER (WHERE e.name = 'verification_submitted' AND NOT (e.props->>'is_resubmission')::boolean) AS t5,
         min(e.occurred_at) FILTER (WHERE e.name = 'professional_verified' AND (e.props->>'is_first_verification')::boolean) AS t6,
         min(e.occurred_at) FILTER (WHERE e.name = 'message_sent' AND e.props->>'sender_role' = 'professional'
                                      AND (e.props->>'is_first_reply')::boolean) AS t7
    FROM joined j
    LEFT JOIN analytics_events e
      ON e.user_id = j.user_id AND e.occurred_at BETWEEN j.t1 AND j.t1 + interval '30 days'
   GROUP BY j.user_id, j.t1
)
SELECT step, label, members
  FROM (VALUES
    (1, 'Joined as professional', (SELECT count(*) FROM firsts)),
    (2, 'Started onboarding', (SELECT count(*) FROM firsts WHERE t2 >= t1)),
    (3, 'Profile complete', (SELECT count(*) FROM firsts WHERE t3 >= t2)),
    (4, 'First project published', (SELECT count(*) FROM firsts WHERE t4 >= t3)),
    (5, 'Submitted for verification', (SELECT count(*) FROM firsts WHERE t5 >= t4)),
    (6, 'Verified', (SELECT count(*) FROM firsts WHERE t6 >= t5)),
    (7, 'First enquiry answered', (SELECT count(*) FROM firsts WHERE t7 >= t6))
  ) AS funnel(step, label, members)
 ORDER BY step;
