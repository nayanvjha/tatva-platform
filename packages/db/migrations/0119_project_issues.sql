-- 0119 snag list (Scenario 2 W4.01, PR-3 of 33-PROJECT-RECORD/04; 33/03 section 1 PR-3 plus severity,
-- location and resolution columns).
--
-- * `project_issues`: a snag (with photos) or an issue on one job, owned by one of the job's two
--   people, with a due date. Status open -> in_progress -> fixed -> accepted, or fixed -> reopened ->
--   in_progress (33/03 section 2). No automatic accept (D-PR-11). Overdue (due before today in India,
--   not accepted) is computed on read, never stored. The API never deletes a row (no DELETE grant).
-- * A room pin names a room id of one version of the job's home project plan (W0.03); the server
--   checks it against the stored scene and copies the room's name. A job without a plan types a
--   location instead.
-- * `project_evidence` gains `issue_id` and `role` (report, fix): a photo now sits on exactly one of a
--   milestone, an issue or an estimate line.
--
-- Rollback: DROP TABLE project_issues CASCADE; ALTER TABLE project_evidence DROP COLUMN role,
-- DROP COLUMN issue_id; restore project_evidence_target_ck from 0116. Enum values (0117, 0118) stay.

CREATE TABLE project_issues (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id        uuid        REFERENCES project_milestones(id) ON DELETE SET NULL,
  kind                text        NOT NULL,
  title               text        NOT NULL,
  detail              text        NOT NULL DEFAULT '',
  severity            text        NOT NULL,
  owner_user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  raised_by_user_id   uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  due_date            date        NOT NULL,
  status              text        NOT NULL DEFAULT 'open',
  plan_id             uuid,
  plan_version        integer,
  plan_room_id        text,
  room_name           text,
  location_note       text,
  resolution_note     text,
  fixed_by_user_id    uuid        REFERENCES users(id) ON DELETE RESTRICT,
  accepted_by_user_id uuid        REFERENCES users(id) ON DELETE RESTRICT,
  reopen_count        integer     NOT NULL DEFAULT 0,
  started_at          timestamptz,
  fixed_at            timestamptz,
  accepted_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_issues_kind_ck     CHECK (kind IN ('snag', 'issue')),
  CONSTRAINT project_issues_severity_ck CHECK (severity IN ('minor', 'major', 'critical')),
  CONSTRAINT project_issues_status_ck
    CHECK (status IN ('open', 'in_progress', 'fixed', 'accepted', 'reopened')),
  CONSTRAINT project_issues_title_ck    CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT project_issues_detail_ck   CHECK (char_length(detail) <= 2000),
  CONSTRAINT project_issues_location_ck
    CHECK (location_note IS NULL OR char_length(location_note) BETWEEN 1 AND 120),
  CONSTRAINT project_issues_room_ck
    CHECK ((plan_room_id IS NULL AND plan_id IS NULL AND plan_version IS NULL AND room_name IS NULL)
        OR (plan_room_id IS NOT NULL AND plan_id IS NOT NULL AND plan_version IS NOT NULL
            AND room_name IS NOT NULL AND char_length(room_name) BETWEEN 1 AND 40)),
  CONSTRAINT project_issues_resolution_ck
    CHECK (resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 500),
  CONSTRAINT project_issues_reopen_ck   CHECK (reopen_count >= 0),
  CONSTRAINT project_issues_fixed_ck
    CHECK (status NOT IN ('fixed', 'accepted') OR (fixed_at IS NOT NULL AND fixed_by_user_id IS NOT NULL)),
  CONSTRAINT project_issues_accepted_ck
    CHECK ((status = 'accepted') = (accepted_at IS NOT NULL AND accepted_by_user_id IS NOT NULL)),
  CONSTRAINT project_issues_started_ck  CHECK (status = 'open' OR started_at IS NOT NULL)
);
CREATE INDEX project_issues_project_status_idx ON project_issues (project_id, status);
CREATE INDEX project_issues_owner_due_idx ON project_issues (owner_user_id, due_date)
  WHERE status <> 'accepted';
CREATE INDEX project_issues_milestone_idx ON project_issues (milestone_id) WHERE milestone_id IS NOT NULL;

-- The raiser, the job and the room never change; an accepted row never changes.
CREATE FUNCTION project_issues_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id <> OLD.project_id OR NEW.raised_by_user_id <> OLD.raised_by_user_id
     OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'project_issues: job, raiser and kind are fixed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'accepted' AND (NEW IS DISTINCT FROM OLD) THEN
    RAISE EXCEPTION 'project_issues: an accepted issue does not change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_issues_guard BEFORE UPDATE ON project_issues
  FOR EACH ROW EXECUTE FUNCTION project_issues_guard();

ALTER TABLE project_evidence
  ADD COLUMN issue_id uuid REFERENCES project_issues(id) ON DELETE CASCADE,
  ADD COLUMN role     text;
ALTER TABLE project_evidence DROP CONSTRAINT project_evidence_target_ck;
ALTER TABLE project_evidence ADD CONSTRAINT project_evidence_target_ck
  CHECK (num_nonnulls(milestone_id, issue_id, line_key) = 1);
ALTER TABLE project_evidence ADD CONSTRAINT project_evidence_role_ck
  CHECK ((issue_id IS NULL AND role IS NULL) OR (issue_id IS NOT NULL AND role IS NOT NULL AND role IN ('report', 'fix')));
CREATE INDEX project_evidence_issue_idx ON project_evidence (issue_id) WHERE issue_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON project_issues TO tatva_app;
GRANT SELECT ON project_issues TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_issues TO tatva_worker;
