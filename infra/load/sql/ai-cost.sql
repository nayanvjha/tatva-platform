-- MB-8-T20 saved SQL (prompt 09 section 11; 21/09 cost model). Read-only. AI spend and outcomes for the
-- current calendar month in India time, per capability, provider and model, then the envelope position
-- against settings `ai.envelope_paise_month`. Cost is the worker's recorded estimate in paise (fake adapter: 0).
WITH month AS (
  SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS since
), runs AS (
  SELECT r.* FROM ai_runs r, month m WHERE r.created_at >= m.since
)
SELECT capability::text,
       coalesce(provider, '(none)')                                   AS provider,
       coalesce(model_id, '(none)')                                   AS model_id,
       count(*)                                                       AS runs,
       count(*) FILTER (WHERE status = 'done')                        AS done,
       count(*) FILTER (WHERE status = 'partial')                     AS partial,
       count(*) FILTER (WHERE status = 'failed')                      AS failed,
       count(*) FILTER (WHERE status = 'blocked_policy')              AS blocked_policy,
       count(*) FILTER (WHERE status = 'cancelled')                   AS cancelled,
       count(*) FILTER (WHERE data_left_india)                        AS left_india,
       sum(tokens_in)                                                 AS tokens_in,
       sum(tokens_out)                                                AS tokens_out,
       sum(images_out)                                                AS images_out,
       sum(cost_paise)                                                AS cost_paise,
       round(sum(cost_paise)::numeric / nullif(count(*) FILTER (WHERE status IN ('done', 'partial')), 0), 1)
                                                                      AS paise_per_useful_run,
       percentile_disc(0.5)  WITHIN GROUP (ORDER BY latency_ms)       AS latency_p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms)       AS latency_p95_ms
  FROM runs
 GROUP BY 1, 2, 3
 ORDER BY cost_paise DESC, runs DESC;

-- Envelope position: month spend against the configured monthly envelope (absent setting: no cap).
SELECT (SELECT coalesce(sum(cost_paise), 0) FROM ai_runs r, (SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AS since) m
         WHERE r.created_at >= m.since)                                AS month_cost_paise,
       (SELECT value FROM settings WHERE key = 'ai.envelope_paise_month')          AS envelope_setting,
       (SELECT value FROM settings WHERE key = 'ai.kill_switch')       AS kill_switch_setting;
