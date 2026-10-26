-- MB-6 saved SQL (prompt 07 MB-6-T15): removal requests by kind and SLA state. Read-only.
-- "met" means resolved by due_at; "late" resolved after it; "open on time" and "overdue" are
-- the requests still open now. The acknowledgement clock applies to rights-holder notices only.
SELECT kind::text AS kind,
       count(*)                                                                    AS requests,
       count(*) FILTER (WHERE status = 'resolved' AND resolved_at <= due_at)       AS met,
       count(*) FILTER (WHERE status = 'resolved' AND resolved_at > due_at)        AS late,
       count(*) FILTER (WHERE status <> 'resolved' AND due_at >= now())            AS open_on_time,
       count(*) FILTER (WHERE status <> 'resolved' AND due_at < now())             AS overdue,
       count(*) FILTER (WHERE acknowledge_due_at IS NOT NULL
                          AND coalesce(acknowledged_at, now()) > acknowledge_due_at) AS acknowledged_late,
       count(*) FILTER (WHERE resolution = 'removed')                             AS removed,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - received_at) / 3600)
         FILTER (WHERE status = 'resolved')                                        AS median_hours_to_resolve
  FROM removal_requests
 GROUP BY kind
 ORDER BY kind;
