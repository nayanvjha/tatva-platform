-- P15 saved SQL a05 (13 §4.5, P15 7.9): verification operations. The queue from verification_cases
-- (live state) and the last 28 days of decisions from staff events (staff rows are read here on
-- purpose: this is staff work, never a member measure). Read-only.
WITH internal AS (
  SELECT jsonb_array_elements_text(value)::uuid AS user_id
    FROM settings WHERE key = 'analytics.internal_user_ids'
),
counted_events AS (
  SELECT e.* FROM analytics_events e
   WHERE e.actor_type <> 'staff'
     AND (e.user_id IS NULL OR e.user_id NOT IN (SELECT user_id FROM internal))
),
decided AS (
  SELECT props FROM analytics_events
   WHERE name = 'verification_decided' AND occurred_at > now() - interval '28 days'
)
SELECT (SELECT count(*) FROM verification_cases WHERE status = 'pending') AS queue_size,
       (SELECT count(*) FROM verification_cases
         WHERE status = 'pending' AND submitted_at < now() - interval '24 hours') AS older_than_24h,
       (SELECT round(extract(epoch FROM now() - min(submitted_at)) / 3600)
          FROM verification_cases WHERE status = 'pending') AS oldest_hours,
       (SELECT count(*) FROM decided) AS decisions,
       (SELECT count(*) FROM decided WHERE props->>'outcome' = 'verified') AS verified,
       (SELECT count(*) FROM decided WHERE props->>'outcome' = 'needs_more') AS needs_more,
       (SELECT count(*) FROM decided WHERE props->>'outcome' = 'rejected') AS rejected,
       (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'hours_since_submitted')::numeric)
          FROM decided) AS median_hours_to_decision,
       (SELECT count(*) FROM counted_events
         WHERE name = 'verification_submitted' AND (props->>'is_resubmission')::boolean
           AND occurred_at > now() - interval '28 days') AS resubmissions;
