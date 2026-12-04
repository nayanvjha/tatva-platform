-- 0123 controlled job closure (Scenario 2 W4.03, PR-3 of 33-PROJECT-RECORD/04; 33/03 section 2;
-- D-PR-13, D-PR-18; decisions D-S2-4301 onward).
--
-- * `approvals.subject_kind` gains `handover`: the homeowner's acceptance of handover, which closes the
--   job (scope `execution`, subject the job, version the accepted estimate version). The existing
--   freeze trigger (0093) keeps the row unchangeable.
-- * A closed job is final: once `projects.status` is `closed`, the status and `closed_at` never change
--   (no reopen; a new job is started instead).
-- * A closed job's agreed timeline, date history, photo evidence and snag list are frozen: inserts and
--   updates are refused. The one update allowed is erasure clearing a person link to NULL (the date
--   mover, the photo uploader). Deletes are not refused here: the API has no DELETE grant on these
--   tables, and the worker's erasure (the erased person's photos) and the file purge cascade must still
--   run on a kept closed job. Handover lines were frozen at close by 0121.
--
-- Rollback (forward-only migrator; a later migration would): DROP TRIGGER project_closed_freeze on the
-- four tables and projects_closed_final on projects; DROP FUNCTION project_closed_freeze,
-- projects_closed_final; put approvals_kind_ck back without `handover` once no such row exists. Closed
-- rows stay valid under the 0041 checks. The 0122 enum value stays.

ALTER TABLE approvals DROP CONSTRAINT approvals_kind_ck;
ALTER TABLE approvals ADD CONSTRAINT approvals_kind_ck
  CHECK (subject_kind IN ('estimate', 'plan_quote', 'execution', 'redesign', 'plan_version', 'design_version',
                          'drawing_issue', 'sample', 'milestone', 'handover'));

CREATE FUNCTION projects_closed_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' AND (NEW.status, NEW.closed_at) IS DISTINCT FROM (OLD.status, OLD.closed_at) THEN
    RAISE EXCEPTION 'projects: a closed job stays closed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER projects_closed_final BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_closed_final();

-- One function for the four tables. The trigger arguments name the person columns erasure may clear.
CREATE FUNCTION project_closed_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pid uuid;
  n   jsonb;
  o   jsonb;
  c   text;
BEGIN
  IF TG_TABLE_NAME = 'project_milestone_date_changes' THEN
    SELECT m.project_id INTO pid FROM project_milestones m WHERE m.id = NEW.milestone_id;
  ELSE
    pid := NEW.project_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = pid AND status = 'closed') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    n := to_jsonb(NEW) - 'updated_at';
    o := to_jsonb(OLD) - 'updated_at';
    FOR i IN 0 .. TG_NARGS - 1 LOOP
      c := TG_ARGV[i];
      IF (n -> c) IS DISTINCT FROM (o -> c) AND jsonb_typeof(n -> c) <> 'null' THEN
        RAISE EXCEPTION '%: the job is closed', TG_TABLE_NAME USING ERRCODE = 'check_violation';
      END IF;
      n := n - c;
      o := o - c;
    END LOOP;
    IF n = o THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '%: the job is closed', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER project_closed_freeze BEFORE INSERT OR UPDATE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_closed_freeze();
CREATE TRIGGER project_closed_freeze BEFORE INSERT OR UPDATE ON project_milestone_date_changes
  FOR EACH ROW EXECUTE FUNCTION project_closed_freeze('changed_by_user_id');
CREATE TRIGGER project_closed_freeze BEFORE INSERT OR UPDATE ON project_evidence
  FOR EACH ROW EXECUTE FUNCTION project_closed_freeze('uploaded_by_user_id');
CREATE TRIGGER project_closed_freeze BEFORE INSERT OR UPDATE ON project_issues
  FOR EACH ROW EXECUTE FUNCTION project_closed_freeze();
