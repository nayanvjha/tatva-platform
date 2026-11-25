-- 0071 ARD 10 (AI Room Design Engine prompt 10): version branches inside a workspace project.
-- "Branch" adds a `copy` version of an earlier version to the same project, its parent in
-- `source_version_id`, and makes it current, so the history shows a tree (decision register note,
-- 25 Nov 2026). The copy shares the image file of its parent, so the old one-file-per-project rule
-- (UNIQUE (project_id, file_id), 0047) now applies to every kind except `copy`; numbers stay unique.
-- Code that finds a version by its file (keep, add) reads non-copy rows only.
-- Additive and forward-only. Undo (only while no project holds two rows with the same file):
--   DROP INDEX redesign_versions_file_uq;
--   ALTER TABLE redesign_versions ADD CONSTRAINT redesign_versions_project_id_file_id_key UNIQUE (project_id, file_id);

DO $$
DECLARE c text;
BEGIN
  SELECT con.conname INTO c
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
   WHERE rel.relname = 'redesign_versions' AND con.contype = 'u'
     AND pg_get_constraintdef(con.oid) = 'UNIQUE (project_id, file_id)';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE redesign_versions DROP CONSTRAINT %I', c);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS redesign_versions_file_uq
  ON redesign_versions (project_id, file_id) WHERE kind <> 'copy';
