-- 0045 (EC-008, home design ecosystem Prompt 008): room photo sets and room findings.
--
-- 1. `room_photo_sets` and `room_photo_set_files`: a room is up to 5 photos, one of them the
--    "Main view" (D-EC-0801). The set is saved after checks that need no AI (owner, scan, type,
--    size, resolution), so photos are kept even while room reading is "not set up" (spec 12.4
--    item 1). The originals stay in `files` untouched; `checks` holds what the server found.
-- 2. `room_findings`: what a room reading saw beyond the existing output (walls in view, doors and
--    windows, surface materials, a confidence word per item) and the person's own corrections,
--    kept apart from `ai_runs.output` so installed app builds keep reading it (D-EC-0803).
--    `provenance` says the reading came from uncalibrated photos and holds no measurement
--    (D-EC-0805). Rows go with the run (ON DELETE CASCADE); account deletion deletes the runs.

CREATE TABLE room_photo_sets (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reading_run_id   uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
CREATE INDEX room_photo_sets_user_idx ON room_photo_sets (user_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE room_photo_set_files (
  set_id     uuid        NOT NULL REFERENCES room_photo_sets(id) ON DELETE CASCADE,
  file_id    uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  position   smallint    NOT NULL CHECK (position BETWEEN 0 AND 4),
  is_main    boolean     NOT NULL DEFAULT false,
  checks     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (set_id, file_id),
  UNIQUE (set_id, position)
);
CREATE UNIQUE INDEX room_photo_set_files_main_idx ON room_photo_set_files (set_id) WHERE is_main;
CREATE UNIQUE INDEX room_photo_set_files_file_idx ON room_photo_set_files (file_id);

CREATE TABLE room_findings (
  run_id      uuid        PRIMARY KEY REFERENCES ai_runs(id) ON DELETE CASCADE,
  details     jsonb       NOT NULL,
  user_edits  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  provenance  jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON room_photo_sets, room_photo_set_files, room_findings TO tatva_app;
GRANT SELECT, DELETE ON room_photo_sets, room_photo_set_files TO tatva_admin, tatva_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON room_findings TO tatva_worker;
GRANT SELECT, DELETE ON room_findings TO tatva_admin;
