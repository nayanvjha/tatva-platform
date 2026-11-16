-- 0046 (EC-009, home design ecosystem Prompt 009): AI room redesigns.
--
-- `room_redesigns`: one row per `room_redesign` run, tying it to the member's design project and the
-- project version it was made against (D-EC-0901), the saved room it came from (EC-008), the photo
-- or earlier variation the model edited, and the choices asked for (words and fixed lists only, no
-- price, size or brand; D-EC-0903). A revision is a child run (`ai_runs.parent_run_id`). `saved_file_id`
-- is the one variation the person kept in the project (D-EC-0906). The images themselves stay in
-- `files` and `ai_run_outputs` as for every J-30 image run. Rows go with the run, the project or the
-- member (ON DELETE CASCADE); account deletion deletes the projects first.

CREATE TABLE room_redesigns (
  run_id          uuid        PRIMARY KEY REFERENCES ai_runs(id) ON DELETE CASCADE,
  user_id         uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id      uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  base_version    integer     NOT NULL CHECK (base_version >= 0),
  set_id          uuid        REFERENCES room_photo_sets(id) ON DELETE SET NULL,
  source_file_id  uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  request         jsonb       NOT NULL,
  saved_file_id   uuid        REFERENCES files(id) ON DELETE SET NULL,
  saved_at        timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((saved_file_id IS NULL) = (saved_at IS NULL))
);
CREATE INDEX room_redesigns_project_idx ON room_redesigns (project_id, created_at DESC);
CREATE INDEX room_redesigns_user_idx ON room_redesigns (user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON room_redesigns TO tatva_app;
GRANT SELECT, DELETE ON room_redesigns TO tatva_admin, tatva_worker;
