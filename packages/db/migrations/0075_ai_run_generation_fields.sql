-- 0075 generation record fields on ai_runs (G-11, Track G; DATA_MODEL section 3).
--
-- * `project_id`: the spine project a run was made from (G-10 `home_projects`, SET NULL when the
--   project goes; the run stays with its owner until J-10 or retention removes it).
-- * `negative_prompt`: what the member asked the picture not to show (1000 characters at most); PII
--   is stripped by the API before it is stored, as the instruction is.
-- * `mask_file_id`: the stored single-channel `ai_mask` an edit used (RESTRICT, so the bytes cannot
--   go while the run points at them; J-31 marks the mask deleted with the run and J-15 then
--   removes it once the run row is gone).
-- * `credits_charged`: written by G-24's metering; 0 until then.
-- * `ai_file_is_owned_by_project()` also counts `ai_runs.mask_file_id` (0073's body plus one line).
-- * The `tatva_ai` role gets column-level UPDATE on the columns the worker writes (0020 pattern).
--
-- Deletion: no new user-owned table. A run's mask is the member's own `ai_mask` file; J-10 deletes
-- the person's runs and marks their AI files deleted (the existing purpose list gains `ai_mask`).
--
-- Rollback strategy (forward-only migrator): restore the 0073 body of the guard function, drop the
-- two indexes, then `ALTER TABLE ai_runs DROP COLUMN credits_charged, mask_file_id, negative_prompt,
-- project_id` (constraints go with their columns).

ALTER TABLE ai_runs
  ADD COLUMN project_id      uuid    REFERENCES home_projects(id) ON DELETE SET NULL,
  ADD COLUMN negative_prompt text,
  ADD COLUMN mask_file_id    uuid    REFERENCES files(id) ON DELETE RESTRICT,
  ADD COLUMN credits_charged integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT ai_runs_negative_ck CHECK (negative_prompt IS NULL OR char_length(negative_prompt) <= 1000),
  ADD CONSTRAINT ai_runs_credits_ck  CHECK (credits_charged >= 0);

CREATE INDEX ai_runs_project_idx ON ai_runs (project_id, created_at DESC)
  WHERE project_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ai_runs_parent_idx  ON ai_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;
CREATE INDEX ai_runs_mask_idx    ON ai_runs (mask_file_id) WHERE mask_file_id IS NOT NULL;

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
      OR EXISTS (SELECT 1 FROM ai_runs WHERE mask_file_id = fid AND deleted_at IS NULL)
$$;

GRANT UPDATE (project_id, negative_prompt, mask_file_id, credits_charged) ON ai_runs TO tatva_ai;
