-- 0067 AI Room Design Engine schema (ARD prompt 03A, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE; decisions
-- D-ARD-02, D-ARD-04, D-ARD-05, D-ARD-06, D-ARD-07, D-ARD-23, D-ARD-24; review decisions R-01 to R-03).
--
-- Every engine table and column from 05-ARCHITECTURE/03-CANONICAL-NAMES.md (amendments 2, 5, 10, 12,
-- 17, 18 included) lands here, so prompts 03B to 13 add code only. A later prompt that finds one of
-- these missing adds only that column in its own migration and records it as a fallback (R-01).
-- The enum values this file names were added by 0066 (a new value cannot be used in its own
-- transaction).
--
-- What changes, the risk on staging, and the rollback:
-- | Change                                         | Risk on staging                         | Rollback                              |
-- | GRANT INSERT ON ai_run_outputs TO tatva_worker | none                                    | REVOKE in a new migration (never needed) |
-- | ai_runs_one_active_uq -> per capability index  | a member may hold up to the cap of      | new migration recreates the old index after |
-- |                                                | active runs (gateway cap, default 3)    | failing all but the newest active run per user |
-- | CASCADE -> RESTRICT on four file FKs           | a purge of a referenced file now errors | new migration restores CASCADE          |
-- |                                                | instead of deleting a project; the J-15 | (not recommended)                       |
-- |                                                | guard stops it earlier                  |                                         |
-- | Data fix clearing deleted_at on referenced     | restores files the old sweep marked; no | none needed                             |
-- | ai_input files                                 | bytes touched                           |                                         |
-- | New columns and six new tables                 | additive                                | new migration drops them                |
-- Forward-only. To undo, a new migration drops the six new tables and the added columns, restores
-- ai_runs_one_active_uq (only after reducing active runs to one per user) and the CASCADE FKs; the
-- grant and the data fix are kept.
--
-- Notes:
-- * D-ARD-23: tatva_worker had SELECT, UPDATE, DELETE on ai_run_outputs (0020) but storeAiOutput
--   inserts. tatva_ai gets no extra INSERT on ai_usage or room_findings: staging has no
--   DATABASE_URL_AI on the worker (checked read-only on 23 Nov 2026), so J-30 runs as tatva_worker,
--   which already has both. The new-table grants below still follow the 03A grant matrix for tatva_ai.
-- * J-30 runs as tatva_worker on staging; it gains INSERT on redesign_versions (P06 versions on
--   success, P09 ai_edit versions). It already has UPDATE on design_projects (0026).
-- * `design_projects.title` exists (0026) and is reused; `kind` is new (`design`, `workspace`).
--   The workspace room type lives in `workspace_settings.room_type` (canonical amendment 11).
-- * `redesign_versions.source_version_id` (0047) is the parent of an `ai_edit` version; no
--   `parent_version_id` column is added (canonical amendment 21).
-- * `styles` already has `sort_order` (0017); no `sort` column (canonical amendment 2).
-- * workspace_edits.base_version_id is RESTRICT: a version an edit started from cannot be deleted on
--   its own; deleting the project still removes versions and edits together (tested in
--   packages/db/src/ard-engine-schema.test.ts, the account deletion path).
-- * `ai_file_is_owned_by_project` is SECURITY DEFINER so every runtime role can ask it without
--   SELECT on all nine reference tables; it returns a boolean for one id and nothing else.

-- ---------------------------------------------------------------------------------------------
-- 1. Columns on existing tables and the six new tables
-- ---------------------------------------------------------------------------------------------

ALTER TABLE design_projects
  ADD COLUMN kind text NOT NULL DEFAULT 'design',
  ADD COLUMN workspace_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN source_photo_set_id uuid REFERENCES room_photo_sets(id) ON DELETE SET NULL,
  ADD COLUMN source_file_id uuid REFERENCES files(id) ON DELETE RESTRICT,
  ADD COLUMN last_opened_at timestamptz,
  ADD COLUMN source_workspace_project_id uuid REFERENCES design_projects(id) ON DELETE SET NULL,
  ADD CONSTRAINT design_projects_kind_ck CHECK (kind IN ('design', 'workspace')),
  ADD CONSTRAINT design_projects_workspace_settings_ck CHECK (jsonb_typeof(workspace_settings) = 'object');
CREATE INDEX design_projects_workspace_idx ON design_projects (owner_user_id, last_opened_at DESC)
  WHERE kind = 'workspace' AND deleted_at IS NULL;
CREATE INDEX design_projects_source_workspace_idx ON design_projects (source_workspace_project_id)
  WHERE source_workspace_project_id IS NOT NULL;

ALTER TABLE redesign_versions DROP CONSTRAINT redesign_versions_kind_check;
ALTER TABLE redesign_versions
  ADD CONSTRAINT redesign_versions_kind_check CHECK (kind IN ('original', 'ai_redesign', 'copy', 'ai_edit')),
  ADD COLUMN edit_id uuid,
  ADD COLUMN spec_id uuid,
  ADD COLUMN label text,
  ADD CONSTRAINT redesign_versions_label_ck CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 60);

ALTER TABLE room_findings
  ADD COLUMN analysis jsonb,
  ADD COLUMN analysis_version smallint,
  ADD CONSTRAINT room_findings_analysis_version_ck CHECK (analysis_version IS NULL OR analysis_version IN (2, 3));

CREATE TABLE workspace_specs (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  spec             jsonb       NOT NULL,
  compiler_version text        NOT NULL,
  prompt_version   text        NOT NULL,
  instruction_hash text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_specs_hash_ck CHECK (instruction_hash IS NULL OR instruction_hash ~ '^[0-9a-f]{64}$')
);
CREATE INDEX workspace_specs_project_idx ON workspace_specs (project_id, created_at DESC);

CREATE TABLE workspace_references (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id          uuid        NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  role             text        NOT NULL,
  analysis_run_id  uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  analysis         jsonb,
  analysis_status  text        NOT NULL DEFAULT 'pending',
  created_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT workspace_references_role_ck CHECK (role IN ('style', 'colour', 'material', 'furniture', 'lighting', 'layout')),
  CONSTRAINT workspace_references_status_ck CHECK (analysis_status IN ('pending', 'analysing', 'ready', 'refused', 'failed'))
);
CREATE UNIQUE INDEX workspace_references_file_uq ON workspace_references (project_id, file_id)
  WHERE deleted_at IS NULL;
CREATE INDEX workspace_references_project_idx ON workspace_references (project_id) WHERE deleted_at IS NULL;
CREATE INDEX workspace_references_file_idx ON workspace_references (file_id);

CREATE TABLE workspace_edits (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  base_version_id    uuid        NOT NULL REFERENCES redesign_versions(id) ON DELETE RESTRICT,
  mask_file_id       uuid        REFERENCES files(id) ON DELETE RESTRICT,
  selection          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  kind               text        NOT NULL,
  scope              text        NOT NULL,
  failure_code       text,
  instruction        text        NOT NULL,
  run_id             uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  result_version_id  uuid        REFERENCES redesign_versions(id) ON DELETE SET NULL,
  status             text        NOT NULL DEFAULT 'queued',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_edits_kind_ck CHECK (kind IN ('material', 'colour', 'replace', 'remove', 'add', 'lighting')),
  CONSTRAINT workspace_edits_scope_ck CHECK (scope IN ('local', 'whole')),
  CONSTRAINT workspace_edits_instruction_ck CHECK (char_length(instruction) <= 1000),
  CONSTRAINT workspace_edits_status_ck CHECK (status IN ('queued', 'running', 'done', 'failed', 'refused', 'cancelled'))
);
CREATE INDEX workspace_edits_project_idx ON workspace_edits (project_id, created_at DESC);
CREATE INDEX workspace_edits_mask_idx ON workspace_edits (mask_file_id) WHERE mask_file_id IS NOT NULL;
CREATE INDEX workspace_edits_base_idx ON workspace_edits (base_version_id);
CREATE TRIGGER workspace_edits_set_updated_at BEFORE UPDATE ON workspace_edits
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE workspace_turns (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             text        NOT NULL,
  text             text        NOT NULL,
  intent           jsonb,
  planned_changes  jsonb,
  action           jsonb,
  status           text        NOT NULL DEFAULT 'planned',
  run_id           uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_turns_role_ck CHECK (role IN ('member', 'assistant')),
  CONSTRAINT workspace_turns_text_ck CHECK (char_length(text) <= 2000),
  CONSTRAINT workspace_turns_status_ck CHECK (status IN ('planned', 'queued', 'done', 'failed', 'blocked'))
);
CREATE INDEX workspace_turns_project_idx ON workspace_turns (project_id, created_at DESC);

CREATE TABLE ai_eval_ratings (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  eval_run_id     uuid        NOT NULL REFERENCES ai_eval_runs(id) ON DELETE CASCADE,
  case_id         text        NOT NULL,
  pair_key        text        NOT NULL,
  left_ref        text        NOT NULL,
  right_ref       text        NOT NULL,
  rater_staff_id  uuid        NOT NULL REFERENCES staff(id),
  choice          text        NOT NULL,
  scores          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  failures        text[]      NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_eval_ratings_choice_ck CHECK (choice IN ('left', 'right', 'tie', 'both_bad')),
  CONSTRAINT ai_eval_ratings_uq UNIQUE (eval_run_id, pair_key, rater_staff_id)
);

CREATE TABLE ai_run_events (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid        NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  step         text        NOT NULL,
  started_at   timestamptz NOT NULL,
  finished_at  timestamptz,
  outcome      text,
  provider     text,
  latency_ms   integer,
  detail       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_events_latency_ck CHECK (latency_ms IS NULL OR latency_ms >= 0)
);
CREATE INDEX ai_run_events_run_idx ON ai_run_events (run_id, started_at);

ALTER TABLE ai_runs
  ADD COLUMN nonce text,
  ADD COLUMN seed bigint,
  ADD COLUMN spec_id uuid REFERENCES workspace_specs(id) ON DELETE SET NULL,
  ADD COLUMN instruction_hash text,
  ADD COLUMN base_version_id uuid REFERENCES redesign_versions(id) ON DELETE SET NULL,
  ADD COLUMN reserved_paise integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT ai_runs_nonce_ck CHECK (nonce IS NULL OR char_length(nonce) <= 64),
  ADD CONSTRAINT ai_runs_reserved_ck CHECK (reserved_paise >= 0);

ALTER TABLE ai_run_outputs
  ADD COLUMN master_file_id uuid REFERENCES files(id) ON DELETE SET NULL,
  ADD COLUMN concept_label text,
  ADD COLUMN seed_used bigint,
  ADD COLUMN checks jsonb,
  ADD CONSTRAINT ai_run_outputs_concept_label_ck CHECK (concept_label IS NULL OR char_length(concept_label) <= 60);
CREATE INDEX ai_run_outputs_master_idx ON ai_run_outputs (master_file_id) WHERE master_file_id IS NOT NULL;

-- Masters, masks and reference pictures are never public (as ai_input, 0014).
ALTER TABLE files
  ADD CONSTRAINT files_ai_engine_private_ck CHECK (purpose NOT IN ('ai_master', 'ai_mask', 'ai_reference')
                                                   OR visibility = 'private');

ALTER TABLE styles
  ADD COLUMN spec jsonb,
  ADD COLUMN room_types text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT styles_spec_ck CHECK (spec IS NULL OR jsonb_typeof(spec) = 'object');

-- ---------------------------------------------------------------------------------------------
-- 2. Foreign keys that point at the new tables
-- ---------------------------------------------------------------------------------------------

ALTER TABLE redesign_versions
  ADD CONSTRAINT redesign_versions_edit_id_fkey FOREIGN KEY (edit_id) REFERENCES workspace_edits(id) ON DELETE SET NULL,
  ADD CONSTRAINT redesign_versions_spec_id_fkey FOREIGN KEY (spec_id) REFERENCES workspace_specs(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------------------------
-- 3. Reference predicate (D-ARD-04): a file a saved room, redesign, version or workspace row owns
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION ai_file_is_owned_by_project(fid uuid) RETURNS boolean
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
$$;
REVOKE ALL ON FUNCTION ai_file_is_owned_by_project(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_file_is_owned_by_project(uuid) TO tatva_worker, tatva_ai, tatva_app;

-- ---------------------------------------------------------------------------------------------
-- 4. File FK safety and the data fix (D-ARD-04)
-- ---------------------------------------------------------------------------------------------

ALTER TABLE redesign_versions DROP CONSTRAINT redesign_versions_file_id_fkey;
ALTER TABLE redesign_versions DROP CONSTRAINT redesign_versions_original_file_id_fkey;
ALTER TABLE redesign_versions
  ADD CONSTRAINT redesign_versions_file_id_fkey FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE RESTRICT,
  ADD CONSTRAINT redesign_versions_original_file_id_fkey FOREIGN KEY (original_file_id) REFERENCES files(id) ON DELETE RESTRICT;
ALTER TABLE room_photo_set_files DROP CONSTRAINT room_photo_set_files_file_id_fkey;
ALTER TABLE room_photo_set_files
  ADD CONSTRAINT room_photo_set_files_file_id_fkey FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE RESTRICT;
ALTER TABLE room_redesigns DROP CONSTRAINT room_redesigns_source_file_id_fkey;
ALTER TABLE room_redesigns
  ADD CONSTRAINT room_redesigns_source_file_id_fkey FOREIGN KEY (source_file_id) REFERENCES files(id) ON DELETE RESTRICT;

-- Restores rows the old J-31 sweep marked that J-15 has not purged yet (0 on staging on 23 Nov
-- 2026; harmless on a fresh database).
UPDATE files SET deleted_at = NULL
 WHERE deleted_at IS NOT NULL AND purpose = 'ai_input' AND ai_file_is_owned_by_project(id);

-- ---------------------------------------------------------------------------------------------
-- 5. Active-run rule (D-ARD-06) and the reaper index (D-ARD-05)
-- ---------------------------------------------------------------------------------------------

DROP INDEX ai_runs_one_active_uq;
CREATE UNIQUE INDEX ai_runs_one_active_per_cap_uq ON ai_runs (user_id, capability)
  WHERE status IN ('queued', 'running', 'partial');
CREATE INDEX ai_runs_active_idx ON ai_runs (status, updated_at)
  WHERE status IN ('queued', 'running', 'partial');

-- ---------------------------------------------------------------------------------------------
-- 6. Grants (03A grant matrix)
-- ---------------------------------------------------------------------------------------------

GRANT INSERT ON ai_run_outputs TO tatva_worker;
GRANT INSERT ON redesign_versions TO tatva_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_specs, workspace_references, workspace_edits, workspace_turns
  TO tatva_app;
GRANT SELECT ON ai_run_events TO tatva_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ai_run_events, workspace_edits, workspace_specs TO tatva_worker;
GRANT SELECT, UPDATE, DELETE ON workspace_references, workspace_turns TO tatva_worker;

GRANT SELECT, INSERT ON workspace_specs TO tatva_ai;
GRANT SELECT ON workspace_references TO tatva_ai;
GRANT UPDATE (analysis, analysis_status, analysis_run_id) ON workspace_references TO tatva_ai;
GRANT UPDATE (status, action) ON workspace_turns TO tatva_ai;
GRANT INSERT ON ai_run_events TO tatva_ai;
GRANT UPDATE (status, result_version_id, mask_file_id, failure_code, updated_at) ON workspace_edits TO tatva_ai;
-- An UPDATE ... WHERE id = ... also needs SELECT on the columns it filters by; column grants only, so
-- has_table_privilege(..., 'SELECT') stays false as in the matrix.
GRANT SELECT (id, project_id, run_id) ON workspace_turns, workspace_edits TO tatva_ai;

GRANT SELECT ON workspace_specs, workspace_references, workspace_edits, workspace_turns, ai_run_events
  TO tatva_admin;
GRANT SELECT, INSERT ON ai_eval_ratings TO tatva_admin;
