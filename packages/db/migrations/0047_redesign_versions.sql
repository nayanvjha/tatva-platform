-- 0047 (EC-011, home design ecosystem Prompt 011): versions of a room redesign.
--
-- `redesign_versions`: the timeline of one design project's room images. The person's own photo is
-- kept as an `original` version when the first redesign is made from it, every variation the person
-- keeps becomes an `ai_redesign` version, and a duplicate starts a new project with a `copy`. Rows are
-- never overwritten or replaced (D-EC-1101); a note is the only thing that changes. `original_file_id`
-- is the photo a version was made from, so "before and after" works for every version, copies too.
-- `design_projects.current_redesign_version_id` points at the version the person is working on;
-- restore moves the pointer and keeps every version (D-EC-1102). Rows go with the project, the
-- member or the file (ON DELETE CASCADE); account deletion deletes the projects first.

CREATE TABLE redesign_versions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  number             integer     NOT NULL CHECK (number >= 1),
  kind               text        NOT NULL CHECK (kind IN ('original', 'ai_redesign', 'copy')),
  file_id            uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  original_file_id   uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  made_with_ai       boolean     NOT NULL,
  run_id             uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  source_version_id  uuid        REFERENCES redesign_versions(id) ON DELETE SET NULL,
  note               text        CHECK (note IS NULL OR char_length(note) <= 500),
  created_at         timestamptz NOT NULL DEFAULT now(),
  note_updated_at    timestamptz,
  UNIQUE (project_id, number),
  UNIQUE (project_id, file_id),
  CHECK (kind <> 'original' OR (made_with_ai = false AND file_id = original_file_id))
);
CREATE INDEX redesign_versions_user_idx ON redesign_versions (user_id, created_at DESC);

ALTER TABLE design_projects
  ADD COLUMN current_redesign_version_id uuid REFERENCES redesign_versions(id) ON DELETE SET NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON redesign_versions TO tatva_app;
GRANT SELECT, DELETE ON redesign_versions TO tatva_admin, tatva_worker;
