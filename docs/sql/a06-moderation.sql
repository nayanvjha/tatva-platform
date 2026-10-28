-- P15 saved SQL a06 (13 §4.6, P15 7.9): moderation over the last 28 days. Member-side counts come
-- from counted_events (internal accounts out, a00); staff decisions from staff rows on purpose.
-- Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
staff AS (
  SELECT name, props FROM analytics_events
   WHERE actor_type = 'staff' AND occurred_at > now() - interval '28 days'
     AND name IN ('report_decided', 'user_suspended', 'user_reinstated')
),
m AS (
  SELECT * FROM counted_events WHERE occurred_at > now() - interval '28 days'
)
SELECT (SELECT count(*) FROM m WHERE name = 'report_created') AS reports,
       (SELECT count(*) FROM m WHERE name = 'message_sent') AS messages,
       round(1000 * (SELECT count(*) FROM m WHERE name = 'report_created')::numeric
             / nullif((SELECT count(*) FROM m WHERE name = 'message_sent'), 0), 2) AS reports_per_1000_messages,
       (SELECT count(*) FROM staff WHERE name = 'report_decided') AS decisions,
       (SELECT count(*) FROM staff WHERE name = 'report_decided' AND props->>'action' <> 'dismiss') AS upheld,
       (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'hours_since_created')::numeric)
          FROM staff WHERE name = 'report_decided') AS median_hours_to_decision,
       (SELECT count(*) FROM reports WHERE status IN ('open', 'in_review')) AS open_reports,
       round(1000 * (SELECT count(*) FROM m WHERE name = 'block_created')::numeric
             / nullif((SELECT count(*) FROM m WHERE name = 'enquiry_created'
                        AND (props->>'is_new_conversation')::boolean), 0), 2) AS blocks_per_1000_enquiries,
       (SELECT count(*) FROM staff WHERE name = 'user_suspended') AS suspensions,
       (SELECT count(*) FROM staff WHERE name = 'user_reinstated') AS reinstatements,
       (SELECT count(*) FROM m WHERE name = 'portfolio_image_added'
           AND (props->>'is_held_for_review')::boolean) AS held_images,
       (SELECT count(*) FROM m WHERE name = 'portfolio_image_added') AS images_added;
