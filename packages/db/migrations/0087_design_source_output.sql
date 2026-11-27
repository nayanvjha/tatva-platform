-- 0087 design source output (T2-7, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE/09-TATVA-2/T2-7-SPATIAL-PLAN.md).
-- "Plan this room in 3D" from an AI concept: the approximate room remembers the concept (a workspace
-- output) it was made from, so the room can list the concept's pieces and the moodboard made from
-- the same concept ("From this design"). Null for every room made before, or from the reading only.
-- The output is hard-deleted only in account deletion, so SET NULL never meets a live room.
-- Rollback: DROP INDEX design_projects_source_output_idx;
--           ALTER TABLE design_projects DROP COLUMN source_output_id.
ALTER TABLE design_projects
  ADD COLUMN source_output_id uuid REFERENCES ai_run_outputs(id) ON DELETE SET NULL;
CREATE INDEX design_projects_source_output_idx ON design_projects (source_output_id)
  WHERE source_output_id IS NOT NULL;
