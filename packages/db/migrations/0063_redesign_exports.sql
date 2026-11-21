-- 0063 design exports (EC-011a, home design ecosystem Prompt 011a; spec EC-R-11; D-EC-11A01 to
-- D-EC-11A08). A kept redesign version made with AI is downloaded as a PNG with the "Made with AI"
-- mark burned into the pixels, alone or as before and after. Made on the server by J-41
-- (`j41-redesign-export`, the `exports` queue), modelled on the board PDF (0024, J-25) and the plan
-- drawing sheets (0043, J-39): one row per request with honest stages, the PNG stored as a private
-- `redesign_export` file and deleted after delivery by the sweep or by `DELETE`. The new enum value is
-- not used in this file (an enum value added in a transaction cannot be used in it). Additive and
-- forward-only.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'redesign_export';

-- `files.derivation` gains 'redesign_export'. An export is drawn from the version's image, so it keeps
-- `source_file_id` (the AI image) and `files_derived_ck` needs no change.
ALTER TABLE files DROP CONSTRAINT files_derivation_ck;
ALTER TABLE files ADD CONSTRAINT files_derivation_ck
  CHECK (derivation IS NULL
         OR derivation IN ('crop', 'ai_output', 'board_export', 'tile', 'plan_export', 'redesign_export'));

CREATE TABLE redesign_exports (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id           uuid        NOT NULL REFERENCES redesign_versions(id) ON DELETE CASCADE,
  project_id           uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  requested_by_user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind                 text        NOT NULL DEFAULT 'image',
  status               text        NOT NULL DEFAULT 'queued',
  stage                text        NOT NULL DEFAULT 'queued',
  width                integer,
  height               integer,
  byte_size            integer,
  file_id              uuid        REFERENCES files(id) ON DELETE SET NULL,
  failure_reason       text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT redesign_exports_kind_ck    CHECK (kind IN ('image', 'before_after')),
  CONSTRAINT redesign_exports_status_ck  CHECK (status IN ('queued', 'preparing', 'ready', 'failed', 'cancelled')),
  CONSTRAINT redesign_exports_stage_ck   CHECK (stage IN ('queued', 'reading_image', 'adding_mark', 'writing_file',
                                                        'ready', 'failed', 'cancelled')),
  CONSTRAINT redesign_exports_counts_ck  CHECK ((width IS NULL OR width > 0) AND (height IS NULL OR height > 0)
                                              AND (byte_size IS NULL OR byte_size >= 0)),
  CONSTRAINT redesign_exports_failure_ck CHECK (failure_reason IS NULL
                                              OR failure_reason IN ('render', 'design_gone', 'cancelled'))
);
CREATE INDEX redesign_exports_sweep_idx   ON redesign_exports (created_at);
CREATE INDEX redesign_exports_version_idx ON redesign_exports (version_id, created_at DESC);
CREATE INDEX redesign_exports_user_idx    ON redesign_exports (requested_by_user_id);
-- One active export of each kind per version: a second request returns the active one.
CREATE UNIQUE INDEX redesign_exports_active_uq ON redesign_exports (version_id, kind)
  WHERE status IN ('queued', 'preparing');

CREATE TRIGGER redesign_exports_set_updated_at BEFORE UPDATE ON redesign_exports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As plan_exports (0043): the API and the worker read and write; staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON redesign_exports TO tatva_app, tatva_worker;
GRANT SELECT ON redesign_exports TO tatva_admin;
