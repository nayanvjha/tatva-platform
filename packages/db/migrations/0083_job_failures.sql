-- 0083 job failures (G-26, Track G; DATA_MODEL section 10; TD-13, TD-14). A dead-letter list every
-- worker queue writes after a job's last attempt (`onFinalFailure`, apps/worker/src/failures.ts), so
-- no failure is silent: ids only in `object_ref` (never URLs, file keys or member text), the error's
-- class and code, never its message. Staff list them, retry or discard (behind
-- `features.admin_job_failures`, audited). Purged after `ops.job_failures.retention_days` (seed 089).
-- Rollback: DROP TABLE job_failures.
CREATE TABLE job_failures (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  queue                text        NOT NULL,
  job_name             text        NOT NULL,
  job_id               text        NOT NULL,
  attempts             smallint    NOT NULL,
  error_class          text        NOT NULL,
  error_code           text,
  object_ref           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status               text        NOT NULL DEFAULT 'open',
  handled_by_staff_id  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  handled_at           timestamptz,
  CONSTRAINT job_failures_status_ck CHECK (status IN ('open', 'retried', 'discarded')),
  CONSTRAINT job_failures_handled_ck CHECK (status = 'open' OR (handled_by_staff_id IS NOT NULL AND handled_at IS NOT NULL)),
  CONSTRAINT job_failures_text_ck CHECK (
    char_length(queue) BETWEEN 1 AND 40 AND char_length(job_name) BETWEEN 1 AND 80
    AND char_length(job_id) BETWEEN 1 AND 200 AND char_length(error_class) BETWEEN 1 AND 80
    AND (error_code IS NULL OR char_length(error_code) <= 60)),
  CONSTRAINT job_failures_ref_ck CHECK (jsonb_typeof(object_ref) = 'object' AND pg_column_size(object_ref) <= 2048),
  -- One open row per job: a job that fails again after a retry updates nothing; a new row is written.
  CONSTRAINT job_failures_attempts_ck CHECK (attempts >= 0)
);
CREATE INDEX job_failures_status_idx ON job_failures (status, created_at DESC);
CREATE INDEX job_failures_queue_idx ON job_failures (queue, job_name);
CREATE UNIQUE INDEX job_failures_open_uq ON job_failures (queue, job_id) WHERE status = 'open';

GRANT SELECT, INSERT, DELETE ON job_failures TO tatva_worker;
GRANT SELECT, INSERT ON job_failures TO tatva_ai;
GRANT SELECT, UPDATE ON job_failures TO tatva_app;
GRANT SELECT ON job_failures TO tatva_admin;
