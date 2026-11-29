-- 0091 one home project for every job, plan and canvas (Scenario 2 W0.03; decision "home_projects is
-- the single spine", TATVA-SCENARIO-2/05-ARCHITECTURAL-DECISIONS.md). Additive only; no row is moved.
--
-- * `projects.home_project_id`: the professional's job hangs from the homeowner's home project. ON
--   DELETE SET NULL, not RESTRICT: account erasure (worker J-10, deletion.ts) hard-deletes the
--   homeowner's home projects while the job is kept for the professional, so RESTRICT would break
--   erasure. A job with no home project whose homeowner is erased is reported as erased, not orphaned.
-- * `project_members.role` gains `professional`: view, comment, edit assets, and update steps and job
--   records (the API's `projectAccess` table); never manage members, rename, archive or delete.
-- * `project_assets` gains kind `design_version` (a studio design at a version: `design_project_id`
--   plus `design_version`, the composite key of `design_versions`, which has no single id column) and
--   a `pinned` flag. A pinned `plan_version` row has `plan_version` set and a pinned `design_version`
--   row has `design_version` set, so an approval-relevant link never points at "latest".
--   `video_job` stays in the kind list: it has no table yet (G-18) and the row count on staging could
--   not be taken from the build machine, so removing it is left to a later cleanup.
-- * `design_projects.home_project_id`: a room design links to the spine (SET NULL, same reason).
--
-- Rollback strategy (forward-only migrator): a later migration, in this order:
--   UPDATE project_members SET role = 'editor' WHERE role = 'professional';
--   restore project_members_role_ck as in 0074;
--   DELETE FROM project_assets WHERE kind = 'design_version'; restore project_assets_kind_ck and
--   project_assets_typed_ck as in 0074; DROP the pinned check, index and columns pinned,
--   design_project_id, design_version;
--   DROP VIEW project_job_home_candidates; ALTER TABLE projects DROP COLUMN home_project_id; ALTER TABLE design_projects DROP COLUMN
--   home_project_id.

ALTER TABLE projects
  ADD COLUMN home_project_id uuid REFERENCES home_projects(id) ON DELETE SET NULL;
CREATE INDEX projects_home_project_idx ON projects (home_project_id) WHERE home_project_id IS NOT NULL;

ALTER TABLE design_projects
  ADD COLUMN home_project_id uuid REFERENCES home_projects(id) ON DELETE SET NULL;
CREATE INDEX design_projects_home_project_idx ON design_projects (home_project_id)
  WHERE home_project_id IS NOT NULL;

ALTER TABLE project_members DROP CONSTRAINT project_members_role_ck;
ALTER TABLE project_members ADD CONSTRAINT project_members_role_ck
  CHECK (role IN ('editor', 'commenter', 'viewer', 'professional'));

ALTER TABLE project_assets
  ADD COLUMN design_project_id uuid    REFERENCES design_projects(id) ON DELETE CASCADE,
  ADD COLUMN design_version    integer,
  ADD COLUMN pinned            boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT project_assets_design_version_fk FOREIGN KEY (design_project_id, design_version)
    REFERENCES design_versions (project_id, version) ON DELETE CASCADE;

ALTER TABLE project_assets DROP CONSTRAINT project_assets_kind_ck;
ALTER TABLE project_assets ADD CONSTRAINT project_assets_kind_ck
  CHECK (kind IN ('file', 'studio_design', 'library_asset', 'redesign_version', 'ai_output', 'plan_version',
                  'canvas_document', 'video_job', 'board', 'product', 'design_version'));

-- 0074's clauses, each also requiring the two new design columns to be null, plus `design_version`.
ALTER TABLE project_assets DROP CONSTRAINT project_assets_typed_ck;
ALTER TABLE project_assets ADD CONSTRAINT project_assets_typed_ck CHECK (
     (kind = 'file'             AND num_nonnulls(studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND file_id IS NOT NULL)
  OR (kind = 'studio_design'    AND num_nonnulls(file_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0)
  OR (kind = 'library_asset'    AND num_nonnulls(file_id, studio_design_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0)
  OR (kind = 'redesign_version' AND num_nonnulls(file_id, studio_design_id, library_asset_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND redesign_version_id IS NOT NULL)
  OR (kind = 'ai_output'        AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND ai_run_output_id IS NOT NULL)
  OR (kind = 'plan_version'     AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, canvas_document_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND plan_id IS NOT NULL)
  OR (kind = 'canvas_document'  AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, video_job_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND canvas_document_id IS NOT NULL)
  OR (kind = 'video_job'        AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, board_id, catalogue_product_id, design_project_id, design_version) = 0 AND video_job_id IS NOT NULL)
  OR (kind = 'board'            AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, catalogue_product_id, design_project_id, design_version) = 0 AND board_id IS NOT NULL)
  OR (kind = 'product'          AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, design_project_id, design_version) = 0)
  OR (kind = 'design_version'   AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, plan_version, plan_room_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0 AND design_project_id IS NOT NULL)
);

-- A pinned link names its version; only plan and design versions can be pinned.
ALTER TABLE project_assets ADD CONSTRAINT project_assets_pinned_ck CHECK (
  NOT pinned
  OR (kind = 'plan_version'   AND plan_version IS NOT NULL)
  OR (kind = 'design_version' AND design_version IS NOT NULL)
);

CREATE UNIQUE INDEX project_assets_design_version_uq
  ON project_assets (project_id, design_project_id, coalesce(design_version, 0))
  WHERE design_project_id IS NOT NULL AND deleted_at IS NULL;

-- The job backfill's one rule, as a view so the worker (backfill, integrity report) and the API (the
-- console's ambiguous-job list) read the same thing: a live home project of the job's homeowner is a
-- candidate for the job when it holds something shared in the job's conversation: a plan shared there
-- (`plan_shares` kind conversation, the plan filed under that project), a board shared there or named
-- on the job that is an asset of the project, or the job's linked room design filed under it. A job
-- with exactly one candidate is linked; with two or more it is ambiguous and listed for staff; with
-- none it is listed too. Canvases are never shared into a conversation, so they add no candidate.
CREATE VIEW project_job_home_candidates AS
SELECT DISTINCT j.id AS job_id, hp.id AS home_project_id
  FROM projects j
  JOIN home_projects hp ON hp.owner_user_id = j.homeowner_user_id AND hp.deleted_at IS NULL
 WHERE EXISTS (SELECT 1 FROM plan_shares s JOIN home_plans p ON p.id = s.plan_id
                WHERE s.conversation_id = j.conversation_id AND s.kind = 'conversation'
                  AND p.project_id = hp.id AND p.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM project_assets a
                WHERE a.project_id = hp.id AND a.deleted_at IS NULL AND a.board_id IS NOT NULL
                  AND (a.board_id = j.board_id
                       OR a.board_id IN (SELECT bs.board_id FROM board_shares bs
                                          WHERE bs.conversation_id = j.conversation_id
                                            AND bs.kind = 'conversation')))
    OR EXISTS (SELECT 1 FROM design_projects dp
                WHERE dp.id = j.design_project_id AND dp.home_project_id = hp.id
                  AND dp.deleted_at IS NULL);
GRANT SELECT ON project_job_home_candidates TO tatva_app, tatva_admin, tatva_worker;

-- Grants: the new columns sit on tables whose grants already cover them (0041, 0026, 0074):
-- tatva_app SELECT, INSERT, UPDATE on projects and design_projects and full DML on project_assets;
-- tatva_worker full DML on all three; tatva_admin SELECT on projects. Restated here so a reader of
-- this file sees the spine's grants in one place.
GRANT SELECT, INSERT, UPDATE ON projects TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects, project_assets, project_members TO tatva_worker;
GRANT SELECT ON projects TO tatva_admin;
