-- 0077 Creative Canvas documents and elements (G-13, Track G; D-G-05 DECIDED Option A, options note in
-- docs/canvas/G-13-RECORD.md; DATA_MODEL section 5).
--
-- * `canvas_documents`: one canvas, in a spine project (CASCADE with the project) or the owner's own
--   (project null). `kind` is `infinite` or `board_a4` (a migrated A4 board, `source_board_id`, SET NULL
--   so the document survives the board). `version` is the document's write counter: every op batch
--   bumps it. `ydoc_state` is not added (only if D-G-06 is approved, G-16).
-- * `canvas_elements`: every element is a row (DATA_MODEL types); `parent_id` nests groups and frames
--   (CASCADE); `z numeric` orders siblings (midpoint inserts, renumbered when the gap is tiny); `props`
--   is checked by zod per type in the API and capped at 16 KB here; `file_id` is RESTRICT and counted by
--   `ai_file_is_owned_by_project()`, so J-15 never removes a picture a live element shows; `version` per
--   element and `field_versions` (the document version each field was last written at) back the field
--   merge: 409 only for the same field of the same element written after the client's `base_version`.
-- * `project_assets.canvas_document_id` gains its foreign key (G-10 left it without one), CASCADE: a
--   deleted document leaves no dangling asset.
-- * `canvas_versions` is not created here (G-15, the named versions UI).
--
-- Deletion (J-10): a member's documents in their projects cascade with the projects; documents with no
-- project are deleted by J-10 directly. Elements a member made in another member's document are that
-- document's content: J-10 reassigns their `created_by` to the document's owner before the account goes
-- (otherwise the CASCADE would cut holes in someone else's canvas).
--
-- Rollback strategy (forward-only migrator): restore the 0075 guard body; drop the project_assets FK;
-- DROP TABLE canvas_elements, canvas_documents.

CREATE TABLE canvas_documents (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid        REFERENCES home_projects(id) ON DELETE CASCADE,
  owner_user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title             text        NOT NULL,
  kind              text        NOT NULL DEFAULT 'infinite',
  source_board_id   uuid        REFERENCES boards(id) ON DELETE SET NULL,
  version           integer     NOT NULL DEFAULT 1,
  thumbnail_file_id uuid        REFERENCES files(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT canvas_documents_title_ck   CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT canvas_documents_kind_ck    CHECK (kind IN ('infinite', 'board_a4')),
  CONSTRAINT canvas_documents_version_ck CHECK (version >= 1),
  CONSTRAINT canvas_documents_board_ck   CHECK (kind = 'board_a4' OR source_board_id IS NULL)
);
CREATE INDEX canvas_documents_owner_idx   ON canvas_documents (owner_user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX canvas_documents_project_idx ON canvas_documents (project_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX canvas_documents_board_uq ON canvas_documents (source_board_id) WHERE source_board_id IS NOT NULL;
CREATE TRIGGER canvas_documents_set_updated_at BEFORE UPDATE ON canvas_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE canvas_elements (
  id          uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid             NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  parent_id   uuid             REFERENCES canvas_elements(id) ON DELETE CASCADE,
  type        text             NOT NULL,
  z           numeric          NOT NULL,
  x           double precision NOT NULL,
  y           double precision NOT NULL,
  w           double precision NOT NULL,
  h           double precision NOT NULL,
  rotation    real             NOT NULL DEFAULT 0,
  props       jsonb            NOT NULL DEFAULT '{}'::jsonb,
  asset_id    uuid             REFERENCES project_assets(id) ON DELETE SET NULL,
  file_id     uuid             REFERENCES files(id) ON DELETE RESTRICT,
  locked      boolean          NOT NULL DEFAULT false,
  version     integer          NOT NULL DEFAULT 1,
  -- The document version at which each field was last written ({"x": 7, "props": 9, "*": 12 when
  -- deleted}): the server merges a stale batch field by field from it (not in DATA_MODEL; recorded).
  field_versions jsonb         NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz      NOT NULL DEFAULT now(),
  updated_at  timestamptz      NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT canvas_elements_type_ck  CHECK (type IN ('image', 'text', 'shape', 'line', 'frame', 'group', 'sticky',
                                                      'swatch', 'product', 'plan_snapshot', 'video')),
  CONSTRAINT canvas_elements_props_ck CHECK (jsonb_typeof(props) = 'object' AND pg_column_size(props) <= 16384),
  CONSTRAINT canvas_elements_size_ck  CHECK (w >= 0 AND h >= 0),
  CONSTRAINT canvas_elements_version_ck CHECK (version >= 1),
  CONSTRAINT canvas_elements_parent_ck  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX canvas_elements_doc_idx    ON canvas_elements (document_id, z) WHERE deleted_at IS NULL;
CREATE INDEX canvas_elements_file_idx   ON canvas_elements (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX canvas_elements_parent_idx ON canvas_elements (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX canvas_elements_creator_idx ON canvas_elements (created_by);
CREATE TRIGGER canvas_elements_set_updated_at BEFORE UPDATE ON canvas_elements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE project_assets
  ADD CONSTRAINT project_assets_canvas_document_id_fkey
  FOREIGN KEY (canvas_document_id) REFERENCES canvas_documents(id) ON DELETE CASCADE;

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
      OR EXISTS (SELECT 1 FROM canvas_elements WHERE file_id = fid AND deleted_at IS NULL)
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_documents, canvas_elements TO tatva_app, tatva_worker;
GRANT SELECT ON canvas_documents, canvas_elements TO tatva_admin, tatva_ai;
