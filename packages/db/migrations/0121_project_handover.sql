-- 0121 structured handover and the handover pack (Scenario 2 W4.02, PR-3 of 33-PROJECT-RECORD/04;
-- 33/03 section 1 PR-3; D-PR-13, D-PR-14, D-PR-22; decisions D-S2-4201 onward).
--
-- * `projects` gains `handover_requested_at` and `handover_note` (the professional's care and warranty
--   note). A job in `handover` now counts as open: `projects_open_uq` is recreated over proposed, active
--   and handover, so a second job cannot start in the same conversation while one waits for handover.
-- * `project_handover_lines`: one row per line of the accepted estimate version, keyed by `line_key`,
--   with the professional's result (as agreed, changed, not done) and note. The foreign key to
--   `project_estimate_lines` (project, version, line_key) means a line always exists in the version it
--   was taken from. `checked_at` is set exactly when a result is. Which accepted version changed a line
--   is worked out on read from the line history, never stored. No person column: the lines are the
--   professional's statement and stay for the homeowner after either erasure.
-- * A trigger refuses every insert, update and delete of a handover line once its job is closed. A
--   cascade from deleting the job itself is allowed (the parent row is already gone).
-- * `project_exports`: one handover pack request per row, modelled on `plan_exports` (0043): status and
--   stage checks, one active export per job, the PDF as a private `project_export` file, and the SHA-256
--   of the PDF bytes (`content_hash`) so the W4.03 acceptance can point at exactly what was shown. Kept
--   while the job exists (it is the homeowner's record), unlike board and plan exports. The requester is
--   nullable and cleared by account erasure (the row and its hash stay for the other person).
--
-- Rollback (forward-only migrator; a later migration would): move any job in handover back to active,
-- DROP TABLE project_exports, project_handover_lines CASCADE; DROP FUNCTION project_handover_lines_closed;
-- ALTER TABLE projects DROP CONSTRAINT projects_handover_ck, DROP COLUMN handover_note,
-- DROP COLUMN handover_requested_at; recreate projects_open_uq over (proposed, active). Enum values
-- (0120) stay.

ALTER TABLE projects
  ADD COLUMN handover_requested_at timestamptz,
  ADD COLUMN handover_note         text;
ALTER TABLE projects ADD CONSTRAINT projects_handover_note_ck
  CHECK (handover_note IS NULL OR char_length(handover_note) BETWEEN 1 AND 1000);
ALTER TABLE projects ADD CONSTRAINT projects_handover_ck
  CHECK (status <> 'handover' OR handover_requested_at IS NOT NULL);

DROP INDEX projects_open_uq;
CREATE UNIQUE INDEX projects_open_uq ON projects (conversation_id)
  WHERE status IN ('proposed', 'active', 'handover');

CREATE TABLE project_handover_lines (
  project_id       uuid        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  line_key         uuid        NOT NULL,
  estimate_version integer     NOT NULL,
  result           text,
  note             text,
  checked_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, line_key),
  CONSTRAINT project_handover_lines_line_fkey FOREIGN KEY (project_id, estimate_version, line_key)
    REFERENCES project_estimate_lines (project_id, version, line_key) ON DELETE CASCADE,
  CONSTRAINT project_handover_lines_result_ck
    CHECK (result IS NULL OR result IN ('as_agreed', 'changed', 'not_done')),
  CONSTRAINT project_handover_lines_checked_ck CHECK ((result IS NULL) = (checked_at IS NULL)),
  CONSTRAINT project_handover_lines_note_ck
    CHECK (note IS NULL OR (result IS NOT NULL AND char_length(note) BETWEEN 1 AND 280))
);

CREATE TRIGGER project_handover_lines_set_updated_at BEFORE UPDATE ON project_handover_lines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A closed job's handover is frozen. The job row is read, so a delete cascading from the job itself
-- (the row is already gone) is allowed.
CREATE FUNCTION project_handover_lines_closed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pid uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM projects WHERE id = pid AND status = 'closed') THEN
    RAISE EXCEPTION 'project_handover_lines: the job is closed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'project_handover_lines: the job is fixed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER project_handover_lines_closed BEFORE INSERT OR UPDATE OR DELETE ON project_handover_lines
  FOR EACH ROW EXECUTE FUNCTION project_handover_lines_closed();

CREATE TABLE project_exports (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requested_by_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  status               text        NOT NULL DEFAULT 'queued',
  stage                text        NOT NULL DEFAULT 'queued',
  progress_done        integer     NOT NULL DEFAULT 0,
  progress_total       integer     NOT NULL DEFAULT 0,
  page_count           integer,
  byte_size            integer,
  file_id              uuid        REFERENCES files(id) ON DELETE SET NULL,
  content_hash         text,
  error_code           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_exports_status_ck   CHECK (status IN ('queued', 'rendering', 'ready', 'failed')),
  CONSTRAINT project_exports_stage_ck    CHECK (stage IN ('queued', 'reading_record', 'drawing_pages',
                                                          'writing_file', 'ready', 'failed')),
  CONSTRAINT project_exports_progress_ck CHECK (progress_done >= 0 AND progress_total >= 0),
  CONSTRAINT project_exports_counts_ck   CHECK ((page_count IS NULL OR page_count >= 0)
                                                AND (byte_size IS NULL OR byte_size >= 0)),
  CONSTRAINT project_exports_hash_ck     CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT project_exports_ready_ck    CHECK (status <> 'ready' OR content_hash IS NOT NULL),
  CONSTRAINT project_exports_error_ck    CHECK ((status = 'failed') = (error_code IS NOT NULL)
                                                AND (error_code IS NULL
                                                     OR error_code IN ('render', 'project_gone', 'stuck')))
);
CREATE INDEX project_exports_project_idx ON project_exports (project_id, created_at DESC);
CREATE INDEX project_exports_sweep_idx ON project_exports (updated_at) WHERE status IN ('queued', 'rendering');
-- One active export per job: a second request returns the active one.
CREATE UNIQUE INDEX project_exports_active_uq ON project_exports (project_id)
  WHERE status IN ('queued', 'rendering');

CREATE TRIGGER project_exports_set_updated_at BEFORE UPDATE ON project_exports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As W4.01: the API writes lines (DELETE for a re-request that drops a line no longer agreed) and
-- creates exports; staff read; the worker renders, sweeps and erases.
GRANT SELECT, INSERT, UPDATE, DELETE ON project_handover_lines TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON project_exports TO tatva_app;
GRANT SELECT ON project_handover_lines, project_exports TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_handover_lines, project_exports TO tatva_worker;
