-- P15 saved SQL a04 (13 §4.3, P15 7.9): enquiry response for new conversations in the last 28 days
-- that are at least 48 hours old (the [PROPOSED] window): response, decline and unanswered rates, and
-- the first-reply time in seconds. Internal accounts are left out (a00). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
enquiries AS (
  SELECT props->>'conversation_id' AS conversation_id, occurred_at
    FROM counted_events
   WHERE name = 'enquiry_created' AND (props->>'is_new_conversation')::boolean
     AND occurred_at BETWEEN now() - interval '28 days' AND now() - interval '48 hours'
),
outcome AS (
  SELECT q.conversation_id,
         EXISTS (SELECT 1 FROM analytics_events r
                  WHERE r.name = 'message_sent' AND (r.props->>'is_first_reply')::boolean
                    AND r.props->>'conversation_id' = q.conversation_id
                    AND r.occurred_at <= q.occurred_at + interval '48 hours') AS answered,
         EXISTS (SELECT 1 FROM analytics_events d
                  WHERE d.name = 'enquiry_declined' AND d.props->>'conversation_id' = q.conversation_id
                    AND d.occurred_at <= q.occurred_at + interval '48 hours') AS declined
    FROM enquiries q
)
SELECT count(*) AS enquiries,
       count(*) FILTER (WHERE answered) AS answered,
       count(*) FILTER (WHERE declined) AS declined,
       round(count(*) FILTER (WHERE answered)::numeric / nullif(count(*), 0), 3) AS response_rate,
       round(count(*) FILTER (WHERE NOT answered AND NOT declined)::numeric / nullif(count(*), 0), 3)
         AS unanswered_rate,
       (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'seconds_since_enquiry')::numeric)
          FROM counted_events
         WHERE name = 'message_sent' AND (props->>'is_first_reply')::boolean
           AND occurred_at > now() - interval '28 days') AS median_first_reply_s
  FROM outcome;
