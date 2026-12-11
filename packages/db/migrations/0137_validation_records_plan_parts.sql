-- 0137 Validation records for plan part checks (AHS-P02.8, TATVA-AI-HOUSES-SCULTA-RESEARCH doc 26
-- section 5). Approving a Tatva AI part proposal records the part checks (doc 20 layers 1 to 3)
-- of the new plan version in `validation_records`, which until now could only hold a workspace
-- design project's checks (AI3-10, 0107). Expand only:
-- * `home_project_id` and `plan_id`: the home project and the plan a record is about (cascade, so
--   the records go with the plan or the project).
-- * `project_id` (the design project) becomes nullable; every row still names a design project or
--   a plan (`validation_records_owner_ck`).
-- * `run_kind`: what `run_id` points at, `ai_run` (the default, every row before this), a
--   `geometry_job` or a `plan_apply`. `run_id` keeps no foreign key.
-- * `subject_kind` gains `plan_part_spec` (a piece's whole part spec) and `plan_part` (one part); a
--   plan subject must name its plan.
-- Old AI3-10 inserts (with `project_id`, without the new columns) keep working unchanged. Seed 128
-- adds the four `draft` methods the part checks record under.
--
-- Rollback (only once no row uses the new values): DELETE the plan rows; ALTER TABLE
-- validation_records DROP CONSTRAINT validation_records_owner_ck, validation_records_plan_ck,
-- validation_records_run_kind_ck; DROP COLUMN home_project_id, plan_id, run_kind; put the 0107
-- `validation_records_kind_ck` back; ALTER COLUMN project_id SET NOT NULL.

ALTER TABLE validation_records
  ADD COLUMN home_project_id uuid REFERENCES home_projects(id) ON DELETE CASCADE,
  ADD COLUMN plan_id         uuid REFERENCES home_plans(id) ON DELETE CASCADE,
  ADD COLUMN run_kind        text NOT NULL DEFAULT 'ai_run';

ALTER TABLE validation_records ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE validation_records ADD CONSTRAINT validation_records_owner_ck
  CHECK (project_id IS NOT NULL OR plan_id IS NOT NULL);
ALTER TABLE validation_records ADD CONSTRAINT validation_records_run_kind_ck
  CHECK (run_kind IN ('ai_run', 'geometry_job', 'plan_apply'));

ALTER TABLE validation_records DROP CONSTRAINT validation_records_kind_ck;
ALTER TABLE validation_records ADD CONSTRAINT validation_records_kind_ck
  CHECK (subject_kind IN ('room', 'room_piece', 'furniture_spec', 'member_item', 'plan_part_spec', 'plan_part'));
ALTER TABLE validation_records ADD CONSTRAINT validation_records_plan_ck
  CHECK (subject_kind NOT IN ('plan_part_spec', 'plan_part') OR plan_id IS NOT NULL);

CREATE INDEX validation_records_plan_idx ON validation_records (plan_id, subject_version, run_id)
  WHERE plan_id IS NOT NULL;
CREATE INDEX validation_records_home_project_idx ON validation_records (home_project_id)
  WHERE home_project_id IS NOT NULL;
