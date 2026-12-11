-- AHS-P10.5 saved SQL: read-only views of a geometry preview load run on STAGING. Never run it on
-- production. Pass the run window from the harness's results file (`started_at`, `finished_at`):
--   psql "$STAGING_READONLY_URL" -v from='2026-12-20T10:00:00Z' -v to='2026-12-20T10:25:00Z' \
--        -f infra/load/sql/ahs-geom-load.sql
-- Optional: -v job_ids='<uuid>,<uuid>' for query 3 (the `job_id`s in the results file).
-- Every query only reads. The session is set read-only first, so a write would fail.
SET default_transaction_read_only = on;
SET statement_timeout = '30s';
\if :{?job_ids}
\else
  \set job_ids ''
\endif

-- 1. Live watch during a step: what is waiting and running now, and the oldest wait.
SELECT status,
       executor_id,
       count(*)                                                   AS rows,
       count(DISTINCT spec_hash)                                  AS specs,
       round(extract(epoch FROM now() - min(created_at)) * 1000)  AS oldest_ms
  FROM geometry_jobs
 WHERE status IN ('queued', 'running')
 GROUP BY 1, 2
 ORDER BY 1, 2;

-- 2. Built rows in the window (a cache copy has no `cpu_ms`): queue wait (started_at - created_at),
--    run time, CPU, memory and the whole request-to-done time, as p50, p95 and max. Nearest-rank
--    percentiles (`percentile_disc`), the same rule as the harness.
WITH w AS (
  SELECT g.*,
         extract(epoch FROM g.started_at - g.created_at) * 1000  AS queue_ms,
         extract(epoch FROM g.finished_at - g.created_at) * 1000 AS total_ms
    FROM geometry_jobs g
   WHERE g.created_at >= :'from'::timestamptz AND g.created_at < :'to'::timestamptz
)
SELECT executor_id,
       status,
       coalesce(error_code, '-')                                       AS error_code,
       (cpu_ms IS NULL AND status = 'done')                            AS cache_copy,
       count(*)                                                        AS rows,
       round(percentile_disc(0.5)  WITHIN GROUP (ORDER BY queue_ms))   AS queue_p50_ms,
       round(percentile_disc(0.95) WITHIN GROUP (ORDER BY queue_ms))   AS queue_p95_ms,
       round(max(queue_ms))                                            AS queue_max_ms,
       percentile_disc(0.5)  WITHIN GROUP (ORDER BY wall_ms)           AS wall_p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY wall_ms)           AS wall_p95_ms,
       max(wall_ms)                                                    AS wall_max_ms,
       percentile_disc(0.5)  WITHIN GROUP (ORDER BY cpu_ms)            AS cpu_p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY cpu_ms)            AS cpu_p95_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY peak_rss_kb)       AS rss_p95_kb,
       max(peak_rss_kb)                                                AS rss_max_kb,
       round(percentile_disc(0.5)  WITHIN GROUP (ORDER BY total_ms))   AS total_p50_ms,
       round(percentile_disc(0.95) WITHIN GROUP (ORDER BY total_ms))   AS total_p95_ms
  FROM w
 GROUP BY 1, 2, 3, 4
 ORDER BY 1, 2, 3, 4;

-- 3. The harness's own jobs, one row each (empty unless -v job_ids is given): for joining the
--    client's time to done with the server's queue wait and run time.
SELECT id                                                              AS job_id,
       status,
       error_code,
       executor_id,
       (cpu_ms IS NULL AND status = 'done')                            AS cache_copy,
       round(extract(epoch FROM started_at - created_at) * 1000)       AS queue_ms,
       wall_ms,
       cpu_ms,
       peak_rss_kb,
       exit_code,
       round(extract(epoch FROM finished_at - created_at) * 1000)      AS total_ms,
       cancel_requested_at IS NOT NULL                                 AS cancel_asked
  FROM geometry_jobs
 WHERE :'job_ids' <> ''
   AND id = ANY (string_to_array(:'job_ids', ',')::uuid[])
 ORDER BY created_at;

-- 4. Rows that did not end cleanly in the window (AHS-P10.5 section 17: every job ends done,
--    failed with a known code, or cancelled). Expect no rows still queued or running after the
--    run plus the reaper's bound.
SELECT id, status, error_code, executor_id, created_at, started_at, finished_at
  FROM geometry_jobs
 WHERE created_at >= :'from'::timestamptz AND created_at < :'to'::timestamptz
   AND (status IN ('queued', 'running') OR (status = 'failed' AND error_code IS NULL))
 ORDER BY created_at
 LIMIT 50;

-- 5. Tatva AI runs in the same window, per capability (other sessions' runs, or an S5 image run).
--    Geometry-only load writes no `ai_runs` row, so this shows what else ran beside the load.
SELECT capability::text,
       status::text,
       count(*)                                                        AS runs,
       sum(tokens_in)                                                  AS tokens_in,
       sum(tokens_out)                                                 AS tokens_out,
       sum(cost_paise)                                                 AS cost_paise,
       percentile_disc(0.5)  WITHIN GROUP (ORDER BY latency_ms)        AS latency_p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms)        AS latency_p95_ms
  FROM ai_runs
 WHERE created_at >= :'from'::timestamptz AND created_at < :'to'::timestamptz
 GROUP BY 1, 2
 ORDER BY 1, 2;

-- 6. `preview` events in the window (AHS-P02.9 writes one per Tatva AI run whose preview ended in
--    the worker). The harness never sends `proposal_id`, so its own jobs have no run and write
--    none: this counts only previews of Tatva AI proposals made by others in the window.
SELECT e.outcome,
       e.detail ->> 'executor_id'                                      AS executor_id,
       count(*)                                                        AS events,
       percentile_disc(0.5)  WITHIN GROUP (ORDER BY (e.detail ->> 'wall_ms')::int) AS wall_p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY (e.detail ->> 'wall_ms')::int) AS wall_p95_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY e.latency_ms)      AS latency_p95_ms
  FROM ai_run_events e
 WHERE e.step = 'preview'
   AND e.started_at >= :'from'::timestamptz AND e.started_at < :'to'::timestamptz
 GROUP BY 1, 2
 ORDER BY 1, 2;
