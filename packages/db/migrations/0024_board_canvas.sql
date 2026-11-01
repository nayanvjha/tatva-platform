-- 0024 board canvas: phase A4 (Part 11, phase 11.1; A4-PLAN section 4, D-A4-01, D-A4-12, D-A4-13).
-- One canvas document per board (B-04): the page orientation and background and an array of placements
-- (board items or canvas-only text labels, D-A4-02), with a version for conflict detection. Placements are
-- validated by the API (zod), not here. `board_items.layout` and `boards.layout_version` from 0015 stay
-- unused (D-A4-01). Board PDF exports (J-25) are tracked in `board_exports`; their files use the new
-- `board_export` purpose and are deleted after delivery (D-A4-13). The CHECK on files that would use the
-- new enum value is not needed: `files.derivation` already allows 'board_export' (0013).
-- Additive only: a new enum value and two new tables. Forward-only, like every migration here.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'board_export';

CREATE TABLE board_canvases (
  board_id           uuid        PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
  version            integer     NOT NULL DEFAULT 0,
  orientation        text        NOT NULL DEFAULT 'landscape',
  background         text        NOT NULL DEFAULT 'ivory',
  placements         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  updated_by_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_canvases_version_ck     CHECK (version >= 0),
  CONSTRAINT board_canvases_orientation_ck CHECK (orientation IN ('landscape', 'portrait')),
  CONSTRAINT board_canvases_background_ck  CHECK (background IN ('ivory', 'white', 'charcoal')),
  CONSTRAINT board_canvases_placements_ck  CHECK (jsonb_typeof(placements) = 'array')
);

CREATE TABLE board_exports (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id             uuid        NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  requested_by_user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status               text        NOT NULL DEFAULT 'queued',
  options              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  progress_done        integer     NOT NULL DEFAULT 0,
  progress_total       integer     NOT NULL DEFAULT 0,
  page_count           integer,
  byte_size            integer,
  file_id              uuid        REFERENCES files(id) ON DELETE SET NULL,
  failure_reason       text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_exports_status_ck   CHECK (status IN ('queued', 'preparing', 'ready', 'failed', 'cancelled')),
  CONSTRAINT board_exports_progress_ck CHECK (progress_done >= 0 AND progress_total >= 0),
  CONSTRAINT board_exports_options_ck  CHECK (jsonb_typeof(options) = 'object')
);
CREATE INDEX board_exports_sweep_idx ON board_exports (created_at);
CREATE INDEX board_exports_board_idx ON board_exports (board_id, created_at DESC);
-- One active export per board (A4-PLAN section 5): a second request returns the active one.
CREATE UNIQUE INDEX board_exports_active_uq ON board_exports (board_id)
  WHERE status IN ('queued', 'preparing');

GRANT SELECT, INSERT, UPDATE, DELETE ON board_canvases, board_exports TO tatva_app, tatva_worker;
GRANT SELECT ON board_canvases, board_exports TO tatva_admin;
