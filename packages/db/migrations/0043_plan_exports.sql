-- 0043 plan exports (DS-063, TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/PHASE-17-EXPORT;
-- D-DS-252, D-DS-253). Drawing sheets made on the server by J-39 (`j39-plan-sheets`, the `exports`
-- queue), modelled on the board PDF (0024, J-25): one row per request with honest stages, the PDF
-- stored as a private `plan_export` file and deleted after delivery by the sweep or by `DELETE`.
-- DS-064 widens `kind` for the project package. The new enum value is not used in this file (an
-- enum value added in a transaction cannot be used in it). Additive and forward-only.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'plan_export';

-- `files.derivation` (0013) gains 'plan_export'. A sheet set is drawn from a plan, not from another
-- file, so `files_derived_ck` lets it stand without `source_file_id`, as 'board_export' does.
ALTER TABLE files DROP CONSTRAINT files_derivation_ck;
ALTER TABLE files ADD CONSTRAINT files_derivation_ck
  CHECK (derivation IS NULL OR derivation IN ('crop', 'ai_output', 'board_export', 'tile', 'plan_export'));
ALTER TABLE files DROP CONSTRAINT files_derived_ck;
ALTER TABLE files ADD CONSTRAINT files_derived_ck
  CHECK (derivation IS NULL OR derivation = 'board_export' OR derivation = 'tile'
         OR derivation = 'plan_export' OR source_file_id IS NOT NULL);

CREATE TABLE plan_exports (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id              uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  version              integer     NOT NULL,
  kind                 text        NOT NULL DEFAULT 'sheets',
  requested_by_user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status               text        NOT NULL DEFAULT 'queued',
  stage                text        NOT NULL DEFAULT 'queued',
  options              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  progress_done        integer     NOT NULL DEFAULT 0,
  progress_total       integer     NOT NULL DEFAULT 0,
  page_count           integer,
  byte_size            integer,
  file_id              uuid        REFERENCES files(id) ON DELETE SET NULL,
  failure_reason       text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_exports_version_ck  CHECK (version >= 1),
  CONSTRAINT plan_exports_kind_ck     CHECK (kind IN ('sheets')),
  CONSTRAINT plan_exports_status_ck   CHECK (status IN ('queued', 'preparing', 'ready', 'failed', 'cancelled')),
  CONSTRAINT plan_exports_stage_ck    CHECK (stage IN ('queued', 'reading_plan', 'drawing_sheets', 'writing_file',
                                                       'ready', 'failed', 'cancelled')),
  CONSTRAINT plan_exports_options_ck  CHECK (jsonb_typeof(options) = 'object'),
  CONSTRAINT plan_exports_progress_ck CHECK (progress_done >= 0 AND progress_total >= 0),
  CONSTRAINT plan_exports_counts_ck   CHECK ((page_count IS NULL OR page_count >= 0)
                                             AND (byte_size IS NULL OR byte_size >= 0)),
  CONSTRAINT plan_exports_failure_ck  CHECK (failure_reason IS NULL
                                             OR failure_reason IN ('render', 'plan_gone', 'cancelled'))
);
CREATE INDEX plan_exports_sweep_idx ON plan_exports (created_at);
CREATE INDEX plan_exports_plan_idx  ON plan_exports (plan_id, created_at DESC);
-- One active export of each kind per plan: a second request returns the active one.
CREATE UNIQUE INDEX plan_exports_active_uq ON plan_exports (plan_id, kind)
  WHERE status IN ('queued', 'preparing');

CREATE TRIGGER plan_exports_set_updated_at BEFORE UPDATE ON plan_exports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As home_plans (0039): the API and the worker read and write; staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_exports TO tatva_app, tatva_admin, tatva_worker;
