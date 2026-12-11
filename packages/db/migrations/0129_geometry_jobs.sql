-- 0129 Geometry jobs (AHS-P02.4; TATVA-AI-HOUSES-SCULTA-RESEARCH doc 26 section 4, columns and
-- indexes as written there). One row per geometry evaluation of one furniture piece's part spec at
-- one plan version, run by the worker's `geom-eval` job on the existing `ai` queue with the
-- Manifold executor (D-AHS-02) in a sandboxed child process. Why a new table: `ai_runs` needs a
-- capability, prompt version, consent version and data-left-India flag, which describe a provider
-- call; a preview of a person's own edit makes none, and `ai_run_events.run_id` is NOT NULL.
-- What each column holds:
--   - `plan_id`, `plan_version`, `object_id`: the piece and the version whose stored spec is built.
--   - `requested_by`: the person who asked. `run_id`: the Tatva AI run, for a proposal preview
--     (not used until the proposal routes exist; the worker refuses a row that has one).
--   - `spec_hash`: the content address of the spec (family, compiler and finish table versions
--     included); with the executor id and version it keys the cache and the storage key.
--   - `limits`: the hard limits the run had (wall clock, CPU, memory, file size, faces).
--   - `inspection`: the executor's report (bbox and volume per part, contacts), at most 64 KB.
--   - `glb_file_id`, `png_file_id`: the private `geometry_preview` files.
--   - `cpu_ms`, `wall_ms`, `peak_rss_kb`, `exit_code`, `error_code`: what the run measured. The
--     child's stderr is never stored or shown to a member.
--   - `cancel_requested_at`: set by DELETE; the worker stops the child (full handling AHS-P02.9).
-- No personal data beyond `requested_by`. Account erasure: `requested_by` is RESTRICT as `files`
-- owners are; the rows go with their plan (CASCADE), and the deletion job removes plans first.
-- Additionally, every `geometry_preview` file is private (as 0067 does for the AI engine files),
-- and it may be stored as moderation `not_applicable` (made by the server from the plan itself,
-- never shown publicly; the MVP-T8 list of 0127 widened by one value).
-- Additive only. Rollback: DROP TABLE geometry_jobs; ALTER TABLE files DROP CONSTRAINT
-- files_geometry_preview_private_ck; and restore files_not_moderated_ck as 0127 wrote it.

CREATE TABLE geometry_jobs (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id             uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  plan_version        integer     NOT NULL,
  object_id           text        NOT NULL CHECK (object_id ~ '^[a-z0-9_-]{1,40}$'),
  requested_by        uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  run_id              uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  spec_hash           text        NOT NULL CHECK (spec_hash ~ '^[0-9a-f]{64}$'),
  executor_id         text        NOT NULL CHECK (executor_id IN ('sculta-cli', 'ts-box', 'manifold')),
  executor_version    text        NOT NULL CHECK (char_length(executor_version) BETWEEN 1 AND 64),
  compiler_version    text        NOT NULL CHECK (char_length(compiler_version) BETWEEN 1 AND 40),
  status              text        NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  limits              jsonb       NOT NULL CHECK (jsonb_typeof(limits) = 'object'),
  inspection          jsonb       CHECK (inspection IS NULL OR pg_column_size(inspection) <= 65536),
  glb_file_id         uuid        REFERENCES files(id) ON DELETE SET NULL,
  png_file_id         uuid        REFERENCES files(id) ON DELETE SET NULL,
  cpu_ms              integer     CHECK (cpu_ms IS NULL OR cpu_ms >= 0),
  wall_ms             integer     CHECK (wall_ms IS NULL OR wall_ms >= 0),
  peak_rss_kb         integer     CHECK (peak_rss_kb IS NULL OR peak_rss_kb >= 0),
  exit_code           smallint,
  error_code          text        CHECK (error_code IS NULL OR error_code IN
                                    ('GEOMETRY_FAILED', 'TIMED_OUT', 'CANCELLED', 'LIMIT_EXCEEDED', 'INTERNAL')),
  cancel_requested_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz,
  finished_at         timestamptz,
  FOREIGN KEY (plan_id, plan_version) REFERENCES home_plan_versions(plan_id, version) ON DELETE CASCADE
);
CREATE INDEX geometry_jobs_plan_idx  ON geometry_jobs (plan_id, created_at DESC);
CREATE INDEX geometry_jobs_cache_idx ON geometry_jobs (spec_hash, executor_id, executor_version, compiler_version)
  WHERE status = 'done';
CREATE INDEX geometry_jobs_run_idx   ON geometry_jobs (run_id) WHERE run_id IS NOT NULL;

-- The API and the worker write rows; nobody deletes them but the worker (the later sweep).
GRANT SELECT, INSERT, UPDATE ON geometry_jobs TO tatva_app;
GRANT SELECT ON geometry_jobs TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON geometry_jobs TO tatva_worker;

ALTER TABLE files
  ADD CONSTRAINT files_geometry_preview_private_ck CHECK (purpose <> 'geometry_preview' OR visibility = 'private');

ALTER TABLE files
  DROP CONSTRAINT files_not_moderated_ck,
  ADD CONSTRAINT files_not_moderated_ck CHECK (
    moderation_status <> 'not_applicable' OR purpose IN (
      'verification', 'message', 'data_export',
      'site_photo', 'plan_input', 'spec_sample', 'project_evidence',
      'board_export', 'plan_export', 'redesign_export', 'canvas_export', 'project_export',
      'drawing_issue', 'ai_master', 'geometry_preview'
    )
  );
