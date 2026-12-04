-- 0116 agreed milestones (Scenario 2 W4.04, PR-2 of 33-PROJECT-RECORD/03 and 04). The stages both
-- people of a job agreed: each with its agreed condition, planned and current dates, status, photo
-- evidence and a full history of date moves. An agreed amount is a figure written down, never a
-- payment: Tatva never holds, collects or moves money (D-PR-01).
--
-- * `project_estimate_milestones`: the milestones the professional proposed in one estimate version,
--   frozen with that version as its lines are (0041 project_estimate_lines_frozen). Addition beyond
--   33/03: the homeowner accepts milestones as part of the estimate (33/02 PR-11).
-- * `project_milestones`: the agreed timeline, copied from the accepted version in the accept
--   transaction. `milestone_key` is stable across versions so a later accepted version is matched to
--   it (D-S2-4001). `planned_date` is fixed at the first accept and never changes; `due_date` is the
--   current date. Status `withdrawn` (addition) marks a milestone a later version removed;
--   `issue_raised` is set by W4.01.
-- * `project_milestone_date_changes`: append-only history of every date move with its reason. The
--   slip summary is computed from it on read, never typed.
-- * `project_evidence`: a photo (file purpose `project_evidence`, 0115) on exactly one target: a
--   milestone or an estimate line (by its stable line_key). The file going (the uploader's erasure,
--   J-15) takes its evidence row with it.
-- * `approvals` takes `milestone` as a subject kind (scope `execution`): the homeowner's confirm.
--
-- Erasure: person columns are SET NULL and the worker nulls them; an erased homeowner's evidence
-- rows go with her files; milestone rows stay for the professional (D-PR-19).
--
-- Rollback (forward-only migrator): a later migration drops the four tables, their triggers and
-- functions, and puts approvals_kind_ck back without `milestone` once no such row exists. The enum
-- values of 0115 stay unused.

ALTER TABLE approvals DROP CONSTRAINT approvals_kind_ck;
ALTER TABLE approvals ADD CONSTRAINT approvals_kind_ck
  CHECK (subject_kind IN ('estimate', 'plan_quote', 'execution', 'redesign', 'plan_version', 'design_version',
                          'drawing_issue', 'sample', 'milestone'));

-- Milestones proposed in one estimate version.
CREATE TABLE project_estimate_milestones (
  project_id          uuid    NOT NULL,
  version             integer NOT NULL,
  seq                 integer NOT NULL,
  milestone_key       uuid    NOT NULL DEFAULT gen_random_uuid(),
  title               text    NOT NULL,
  planned_date        date    NOT NULL,
  agreed_condition    text    NOT NULL DEFAULT '',
  agreed_amount_paise bigint,
  PRIMARY KEY (project_id, version, seq),
  CONSTRAINT project_estimate_milestones_estimate_fkey FOREIGN KEY (project_id, version)
    REFERENCES project_estimates (project_id, version) ON DELETE CASCADE,
  CONSTRAINT project_estimate_milestones_key_uq UNIQUE (project_id, version, milestone_key),
  CONSTRAINT project_estimate_milestones_seq_ck       CHECK (seq BETWEEN 1 AND 50),
  CONSTRAINT project_estimate_milestones_title_ck     CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT project_estimate_milestones_condition_ck CHECK (char_length(agreed_condition) <= 500),
  CONSTRAINT project_estimate_milestones_amount_ck    CHECK (agreed_amount_paise IS NULL OR agreed_amount_paise >= 0)
);

-- Milestones change only while their version is a draft. A cascade from a deleted estimate passes.
CREATE FUNCTION project_estimate_milestones_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  st project_estimate_status;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT e.status INTO st FROM project_estimates e
     WHERE e.project_id = OLD.project_id AND e.version = OLD.version;
    IF FOUND AND st <> 'draft' THEN
      RAISE EXCEPTION 'project_estimate_milestones_frozen: milestones of a sent estimate never change'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT e.status INTO st FROM project_estimates e
     WHERE e.project_id = NEW.project_id AND e.version = NEW.version;
    IF FOUND AND st <> 'draft' THEN
      RAISE EXCEPTION 'project_estimate_milestones_frozen: milestones of a sent estimate never change'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER project_estimate_milestones_frozen BEFORE INSERT OR UPDATE OR DELETE ON project_estimate_milestones
  FOR EACH ROW EXECUTE FUNCTION project_estimate_milestones_frozen();

-- The agreed timeline of a job.
CREATE TABLE project_milestones (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_key       uuid        NOT NULL,
  seq                 integer     NOT NULL,
  title               text        NOT NULL,
  agreed_condition    text        NOT NULL DEFAULT '',
  agreed_amount_paise bigint,
  planned_date        date        NOT NULL,
  due_date            date        NOT NULL,
  status              text        NOT NULL DEFAULT 'planned',
  estimate_version    integer     NOT NULL,
  note                text,
  started_at          timestamptz,
  submitted_at        timestamptz,
  confirmed_at        timestamptz,
  withdrawn_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_milestones_key_uq        UNIQUE (project_id, milestone_key),
  CONSTRAINT project_milestones_seq_ck        CHECK (seq BETWEEN 1 AND 2000),
  CONSTRAINT project_milestones_title_ck      CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT project_milestones_condition_ck  CHECK (char_length(agreed_condition) <= 500),
  CONSTRAINT project_milestones_amount_ck     CHECK (agreed_amount_paise IS NULL OR agreed_amount_paise >= 0),
  CONSTRAINT project_milestones_note_ck       CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT project_milestones_status_ck     CHECK (status IN ('planned', 'in_progress', 'submitted', 'confirmed',
                                                                'issue_raised', 'withdrawn')),
  CONSTRAINT project_milestones_started_ck    CHECK (status IN ('planned', 'withdrawn') OR started_at IS NOT NULL),
  CONSTRAINT project_milestones_submitted_ck  CHECK (status NOT IN ('submitted', 'confirmed', 'issue_raised')
                                                     OR submitted_at IS NOT NULL),
  CONSTRAINT project_milestones_confirmed_ck  CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL),
  CONSTRAINT project_milestones_withdrawn_ck  CHECK (status <> 'withdrawn' OR withdrawn_at IS NOT NULL)
);
-- The live timeline is ordered by seq; a withdrawn milestone keeps its row and leaves the order.
CREATE UNIQUE INDEX project_milestones_seq_uq ON project_milestones (project_id, seq) WHERE status <> 'withdrawn';

CREATE TRIGGER project_milestones_set_updated_at BEFORE UPDATE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- planned_date is fixed at the first accept; a confirmed milestone never changes again.
CREATE FUNCTION project_milestones_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.planned_date IS DISTINCT FROM OLD.planned_date OR NEW.milestone_key IS DISTINCT FROM OLD.milestone_key
     OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'project_milestones_frozen: the planned date and the key never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'confirmed' AND (NEW.status, NEW.title, NEW.agreed_condition, NEW.agreed_amount_paise,
                                   NEW.due_date, NEW.confirmed_at)
     IS DISTINCT FROM (OLD.status, OLD.title, OLD.agreed_condition, OLD.agreed_amount_paise, OLD.due_date,
                       OLD.confirmed_at) THEN
    RAISE EXCEPTION 'project_milestones_frozen: a confirmed milestone never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_milestones_guard BEFORE UPDATE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_milestones_guard();

-- Every date move, append-only. Only the mover link may clear (erasure).
CREATE TABLE project_milestone_date_changes (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id       uuid        NOT NULL REFERENCES project_milestones(id) ON DELETE CASCADE,
  from_date          date        NOT NULL,
  to_date            date        NOT NULL,
  reason             text        NOT NULL,
  changed_by_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_milestone_date_changes_reason_ck CHECK (char_length(reason) BETWEEN 5 AND 280),
  CONSTRAINT project_milestone_date_changes_move_ck   CHECK (from_date <> to_date)
);
CREATE INDEX project_milestone_date_changes_idx ON project_milestone_date_changes (milestone_id, created_at);
CREATE INDEX project_milestone_date_changes_user_idx ON project_milestone_date_changes (changed_by_user_id)
  WHERE changed_by_user_id IS NOT NULL;

CREATE FUNCTION project_milestone_date_changes_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM project_milestones m WHERE m.id = OLD.milestone_id) THEN
      RAISE EXCEPTION 'project_milestone_date_changes_frozen: date history is never deleted'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.milestone_id, NEW.from_date, NEW.to_date, NEW.reason, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.milestone_id, OLD.from_date, OLD.to_date, OLD.reason, OLD.created_at)
     OR (NEW.changed_by_user_id IS DISTINCT FROM OLD.changed_by_user_id AND NEW.changed_by_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'project_milestone_date_changes_frozen: date history never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_milestone_date_changes_frozen BEFORE UPDATE OR DELETE ON project_milestone_date_changes
  FOR EACH ROW EXECUTE FUNCTION project_milestone_date_changes_frozen();

-- A photo on one milestone or one estimate line of a job.
CREATE TABLE project_evidence (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id        uuid        REFERENCES project_milestones(id) ON DELETE CASCADE,
  line_key            uuid,
  file_id             uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  uploaded_by_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  caption             text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_evidence_target_ck  CHECK ((milestone_id IS NULL) <> (line_key IS NULL)),
  CONSTRAINT project_evidence_caption_ck CHECK (caption IS NULL OR char_length(caption) BETWEEN 1 AND 200),
  CONSTRAINT project_evidence_file_uq    UNIQUE (file_id)
);
CREATE INDEX project_evidence_project_idx ON project_evidence (project_id);
CREATE INDEX project_evidence_milestone_idx ON project_evidence (milestone_id) WHERE milestone_id IS NOT NULL;
CREATE INDEX project_evidence_user_idx ON project_evidence (uploaded_by_user_id) WHERE uploaded_by_user_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON project_estimate_milestones TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON project_milestones TO tatva_app;
GRANT SELECT, INSERT ON project_milestone_date_changes, project_evidence TO tatva_app;
GRANT SELECT ON project_estimate_milestones, project_milestones, project_milestone_date_changes, project_evidence
  TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_estimate_milestones, project_milestones,
  project_milestone_date_changes, project_evidence TO tatva_worker;
