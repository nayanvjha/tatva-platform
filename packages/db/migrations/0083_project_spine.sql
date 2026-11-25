-- 0073 project spine and shared asset library (G-10, Track G; D-G-04 DECIDED "extend home_projects",
-- options note in docs/projects/G-10-RECORD.md section 1).
--
-- One home project holds everything a member makes. Additive only:
-- * `home_projects` gains `cover_file_id` (SET NULL) and `last_activity_at` (list order).
-- * `project_members`: people invited to a project with a role (`editor`, `commenter`, `viewer`, the
--   set in `plan_members`, 0053) and the same status set including `left`; invite by phone keeps only
--   the sha256 and the last four digits, as 0053.
-- * `project_assets`: one row per thing in a project, pointing at an existing row (never owning
--   bytes, except `file` uploads, whose file is RESTRICT). `kind` names the one typed column that is
--   set (a CHECK per kind). `provenance` is written by the server only (ADR 0008): origin, licence id
--   and rights snapshot, AI run and model, parent asset, data left India, measurement state.
--   `canvas_document_id` and `video_job_id` are kept without foreign keys until G-13 and G-18.
-- * `ai_file_is_owned_by_project()` also counts `project_assets.file_id`, so J-15 never removes a file
--   a project still uses.
--
-- Account deletion (worker J-10): J-10 deletes the member's home projects (cascading their members and
-- assets), the member's own memberships in other projects, and the assets the member added to other
-- projects; then files are released for J-15. Nothing here is moved or rewritten: existing design
-- projects and boards are linked by a backfill job (G-10) that runs only while `features.project_spine`
-- is on.
--
-- Rollback strategy (forward-only migrator): a later migration, in this order:
--   restore `ai_file_is_owned_by_project` as in 0071; DROP TABLE project_assets, project_members;
--   ALTER TABLE home_projects DROP COLUMN cover_file_id, DROP COLUMN last_activity_at.

ALTER TABLE home_projects
  ADD COLUMN cover_file_id    uuid        REFERENCES files(id) ON DELETE SET NULL,
  ADD COLUMN last_activity_at timestamptz NOT NULL DEFAULT now();
UPDATE home_projects SET last_activity_at = updated_at;
CREATE INDEX home_projects_activity_idx ON home_projects (owner_user_id, last_activity_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE project_members (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid        NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE,
  user_id              uuid        REFERENCES users(id) ON DELETE CASCADE,
  invited_phone_hash   text,
  invited_phone_last4  text,
  role                 text        NOT NULL,
  status               text        NOT NULL DEFAULT 'invited',
  invited_by           uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  responded_at         timestamptz,
  removed_at           timestamptz,
  CONSTRAINT project_members_role_ck   CHECK (role IN ('editor', 'commenter', 'viewer')),
  CONSTRAINT project_members_status_ck CHECK (status IN ('invited', 'active', 'declined', 'removed', 'left')),
  CONSTRAINT project_members_who_ck    CHECK (user_id IS NOT NULL OR invited_phone_hash IS NOT NULL),
  CONSTRAINT project_members_hash_ck   CHECK (invited_phone_hash IS NULL OR invited_phone_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT project_members_last4_ck  CHECK (invited_phone_last4 IS NULL OR invited_phone_last4 ~ '^[0-9]{4}$')
);
CREATE UNIQUE INDEX project_members_user_uq  ON project_members (project_id, user_id)
  WHERE user_id IS NOT NULL AND status IN ('invited', 'active');
CREATE UNIQUE INDEX project_members_phone_uq ON project_members (project_id, invited_phone_hash)
  WHERE invited_phone_hash IS NOT NULL AND status IN ('invited', 'active');
CREATE INDEX project_members_member_idx  ON project_members (user_id) WHERE status IN ('invited', 'active');
CREATE INDEX project_members_pending_idx ON project_members (invited_phone_hash)
  WHERE user_id IS NULL AND status = 'invited';

CREATE TABLE project_assets (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid        NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE,
  kind                 text        NOT NULL,
  file_id              uuid        REFERENCES files(id) ON DELETE RESTRICT,
  studio_design_id     uuid        REFERENCES studio_designs(id) ON DELETE SET NULL,
  library_asset_id     uuid        REFERENCES library_assets(id) ON DELETE SET NULL,
  redesign_version_id  uuid        REFERENCES redesign_versions(id) ON DELETE CASCADE,
  ai_run_output_id     uuid        REFERENCES ai_run_outputs(id) ON DELETE CASCADE,
  plan_id              uuid        REFERENCES home_plans(id) ON DELETE CASCADE,
  plan_version         integer,
  plan_room_id         text,
  canvas_document_id   uuid,       -- foreign key added in G-13
  video_job_id         uuid,       -- foreign key added in G-18
  board_id             uuid        REFERENCES boards(id) ON DELETE CASCADE,
  catalogue_product_id uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL,
  title                text,
  source_kind          text        NOT NULL,
  made_with_ai         boolean     NOT NULL DEFAULT false,
  provenance           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  added_by             uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  CONSTRAINT project_assets_kind_ck   CHECK (kind IN ('file', 'studio_design', 'library_asset', 'redesign_version',
                                                      'ai_output', 'plan_version', 'canvas_document', 'video_job',
                                                      'board', 'product')),
  CONSTRAINT project_assets_source_ck CHECK (source_kind IN ('upload', 'collection', 'studio', 'canvas', 'plan',
                                                             'video', 'catalogue', 'board')),
  CONSTRAINT project_assets_title_ck  CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT project_assets_prov_ck   CHECK (jsonb_typeof(provenance) = 'object' AND pg_column_size(provenance) <= 8192),
  CONSTRAINT project_assets_room_ck   CHECK (plan_room_id IS NULL OR (kind = 'plan_version' AND char_length(plan_room_id) <= 64)),
  -- Exactly the typed column for `kind` is set (one clause per kind). The SET NULL columns may become
  -- null later when their row goes; the item then reads as no longer available.
  CONSTRAINT project_assets_typed_ck  CHECK (
       (kind = 'file'             AND num_nonnulls(studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0 AND file_id IS NOT NULL)
    OR (kind = 'studio_design'    AND num_nonnulls(file_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0)
    OR (kind = 'library_asset'    AND num_nonnulls(file_id, studio_design_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0)
    OR (kind = 'redesign_version' AND num_nonnulls(file_id, studio_design_id, library_asset_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0 AND redesign_version_id IS NOT NULL)
    OR (kind = 'ai_output'        AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, plan_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0 AND ai_run_output_id IS NOT NULL)
    OR (kind = 'plan_version'     AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, canvas_document_id, video_job_id, board_id, catalogue_product_id) = 0 AND plan_id IS NOT NULL)
    OR (kind = 'canvas_document'  AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, video_job_id, board_id, catalogue_product_id) = 0 AND canvas_document_id IS NOT NULL)
    OR (kind = 'video_job'        AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, board_id, catalogue_product_id) = 0 AND video_job_id IS NOT NULL)
    OR (kind = 'board'            AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, catalogue_product_id) = 0 AND board_id IS NOT NULL)
    OR (kind = 'product'          AND num_nonnulls(file_id, studio_design_id, library_asset_id, redesign_version_id, ai_run_output_id, plan_id, canvas_document_id, video_job_id, board_id) = 0)
  )
);
CREATE TRIGGER project_assets_set_updated_at BEFORE UPDATE ON project_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX project_assets_project_idx ON project_assets (project_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX project_assets_added_by_idx ON project_assets (added_by);
CREATE INDEX project_assets_file_idx ON project_assets (file_id) WHERE file_id IS NOT NULL;
-- One live asset per thing per project: saving the same item twice returns the existing asset.
CREATE UNIQUE INDEX project_assets_design_uq   ON project_assets (project_id, studio_design_id)    WHERE studio_design_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_library_uq  ON project_assets (project_id, library_asset_id)    WHERE library_asset_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_version_uq  ON project_assets (project_id, redesign_version_id) WHERE redesign_version_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_output_uq   ON project_assets (project_id, ai_run_output_id)    WHERE ai_run_output_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_plan_uq     ON project_assets (project_id, plan_id, coalesce(plan_version, 0), coalesce(plan_room_id, '')) WHERE plan_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_board_uq    ON project_assets (project_id, board_id)            WHERE board_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_product_uq  ON project_assets (project_id, catalogue_product_id) WHERE catalogue_product_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX project_assets_file_uq     ON project_assets (project_id, file_id)             WHERE file_id IS NOT NULL AND deleted_at IS NULL;

-- J-15's guard also keeps a file a project asset uses (0071's body, plus one line).
CREATE OR REPLACE FUNCTION ai_file_is_owned_by_project(fid uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM room_photo_set_files WHERE file_id = fid)
      OR EXISTS (SELECT 1 FROM room_redesigns WHERE source_file_id = fid OR saved_file_id = fid)
      OR EXISTS (SELECT 1 FROM redesign_versions WHERE file_id = fid OR original_file_id = fid)
      OR EXISTS (SELECT 1 FROM design_projects WHERE source_file_id = fid)
      OR EXISTS (SELECT 1 FROM workspace_references WHERE file_id = fid)
      OR EXISTS (SELECT 1 FROM workspace_edits WHERE mask_file_id = fid)
      OR EXISTS (SELECT 1 FROM ai_run_outputs o
                  WHERE o.master_file_id = fid AND o.file_id IS NOT NULL
                    AND (EXISTS (SELECT 1 FROM redesign_versions v WHERE v.file_id = o.file_id)
                      OR EXISTS (SELECT 1 FROM room_redesigns r WHERE r.saved_file_id = o.file_id)))
      OR EXISTS (SELECT 1 FROM collections WHERE cover_file_id = fid)
      OR EXISTS (SELECT 1 FROM project_assets WHERE file_id = fid AND deleted_at IS NULL)
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON project_members, project_assets TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_members, project_assets TO tatva_worker;
GRANT SELECT ON project_members, project_assets TO tatva_admin, tatva_ai;
