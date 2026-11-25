-- 0080 Creative Canvas versions, comments, exports and share links (G-15, Track G; DATA_MODEL section 5
-- plus two additions recorded in docs/canvas/G-15-RECORD.md: `canvas_comment_reads` and `canvas_shares`).
--
-- * `canvas_versions`: a named snapshot of every live element (the G-13 element rows as JSON). Restore
--   never rewrites history: it applies the snapshot as a new op batch, which bumps the document version,
--   and saves a new version row that names the one it came from. `file_ids` lists the pictures the
--   snapshot shows, so J-15 keeps them while the version exists (`ai_file_is_owned_by_project`).
-- * `canvas_threads` and `canvas_comments` copy the plan comments pattern (0054): a thread is pinned to
--   an element (kept at its last x, y when the element goes) or to a point; replies are one level; a
--   removed comment keeps its row with no body. `canvas_comment_reads` keeps each person's read marker.
-- * `canvas_exports`: one export of a selection, frames or the whole board, as PNG, JPG or PDF, run by
--   the `canvas-export` queue; one active export per document (partial unique index).
-- * `canvas_shares`: view-only or comment-only links, stored as a SHA-256 hash of the token, with an
--   expiry and a revoke time. Editors come from `project_members`, never from a link.
--
-- Deletion (J-10): a member's own documents go with their projects or directly (G-13). On other
-- people's canvases their comments keep their rows with the author set to null and the body removed
-- (as `plan_comments`); their threads keep the anchor with `created_by` null; their read markers,
-- share links and exports are deleted (CASCADE on the user). J-15 purges `canvas_export` files the
-- sweep marks deleted.
--
-- Rollback strategy (forward-only migrator): restore the 0077 body of ai_file_is_owned_by_project;
-- DROP TABLE canvas_shares, canvas_exports, canvas_comment_reads, canvas_comments, canvas_threads,
-- canvas_versions.

CREATE TABLE canvas_versions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id      uuid        NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  number           integer     NOT NULL,
  label            text,
  snapshot         jsonb       NOT NULL,
  file_ids         uuid[]      NOT NULL DEFAULT '{}',
  element_count    integer     NOT NULL,
  doc_version      integer     NOT NULL,
  restored_from    integer,
  made_by          uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT canvas_versions_number_uq   UNIQUE (document_id, number),
  CONSTRAINT canvas_versions_number_ck   CHECK (number >= 1),
  CONSTRAINT canvas_versions_label_ck    CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 80),
  CONSTRAINT canvas_versions_snapshot_ck CHECK (jsonb_typeof(snapshot) = 'array'),
  CONSTRAINT canvas_versions_count_ck    CHECK (element_count >= 0)
);
CREATE INDEX canvas_versions_files_idx ON canvas_versions USING gin (file_ids);

CREATE TABLE canvas_threads (
  id                uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id       uuid             NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  made_on_version   integer          NOT NULL,
  anchor_kind       text             NOT NULL,
  element_id        uuid,
  x                 double precision NOT NULL,
  y                 double precision NOT NULL,
  created_by        uuid             REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz      NOT NULL DEFAULT now(),
  resolved_at       timestamptz,
  resolved_by       uuid             REFERENCES users(id) ON DELETE SET NULL,
  last_activity_at  timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT canvas_threads_version_ck  CHECK (made_on_version >= 1),
  CONSTRAINT canvas_threads_anchor_ck   CHECK ((anchor_kind = 'element' AND element_id IS NOT NULL)
                                            OR (anchor_kind = 'point' AND element_id IS NULL)),
  CONSTRAINT canvas_threads_resolved_ck CHECK (resolved_by IS NULL OR resolved_at IS NOT NULL)
);
CREATE INDEX canvas_threads_document_idx ON canvas_threads (document_id, resolved_at, last_activity_at DESC);
CREATE INDEX canvas_threads_creator_idx  ON canvas_threads (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE canvas_comments (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       uuid        NOT NULL REFERENCES canvas_threads(id) ON DELETE CASCADE,
  author_user_id  uuid        REFERENCES users(id) ON DELETE SET NULL,
  body            text,
  mentions        uuid[]      NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  edited_at       timestamptz,
  deleted_at      timestamptz,
  CONSTRAINT canvas_comments_body_ck     CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT canvas_comments_removed_ck  CHECK (deleted_at IS NULL OR body IS NULL),
  CONSTRAINT canvas_comments_mentions_ck CHECK (cardinality(mentions) <= 20)
);
CREATE INDEX canvas_comments_thread_idx ON canvas_comments (thread_id, created_at);
CREATE INDEX canvas_comments_author_idx ON canvas_comments (author_user_id) WHERE author_user_id IS NOT NULL;

CREATE TABLE canvas_comment_reads (
  document_id  uuid        NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, user_id)
);
CREATE INDEX canvas_comment_reads_user_idx ON canvas_comment_reads (user_id);

CREATE TABLE canvas_exports (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id    uuid        NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  requested_by   uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  format         text        NOT NULL,
  scope          jsonb       NOT NULL,
  scale          smallint    NOT NULL DEFAULT 1,
  doc_version    integer     NOT NULL,
  status         text        NOT NULL DEFAULT 'queued',
  stage          text,
  progress       smallint    NOT NULL DEFAULT 0,
  page_count     integer,
  file_id        uuid        REFERENCES files(id) ON DELETE SET NULL,
  error_code     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  CONSTRAINT canvas_exports_format_ck   CHECK (format IN ('png', 'jpg', 'pdf')),
  CONSTRAINT canvas_exports_scope_ck    CHECK (jsonb_typeof(scope) = 'object' AND pg_column_size(scope) <= 16384),
  CONSTRAINT canvas_exports_scale_ck    CHECK (scale IN (1, 2)),
  CONSTRAINT canvas_exports_status_ck   CHECK (status IN ('queued', 'preparing', 'rendering', 'ready', 'failed', 'cancelled')),
  CONSTRAINT canvas_exports_progress_ck CHECK (progress BETWEEN 0 AND 100),
  CONSTRAINT canvas_exports_ready_ck    CHECK (status <> 'ready' OR file_id IS NOT NULL OR finished_at IS NOT NULL),
  CONSTRAINT canvas_exports_error_ck    CHECK (error_code IS NULL OR char_length(error_code) <= 64)
);
CREATE UNIQUE INDEX canvas_exports_active_uq ON canvas_exports (document_id)
  WHERE status IN ('queued', 'preparing', 'rendering');
CREATE INDEX canvas_exports_user_idx  ON canvas_exports (requested_by, created_at DESC);
CREATE INDEX canvas_exports_sweep_idx ON canvas_exports (finished_at) WHERE finished_at IS NOT NULL;
CREATE TRIGGER canvas_exports_set_updated_at BEFORE UPDATE ON canvas_exports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE canvas_shares (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid        NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE,
  token_hash    text        NOT NULL,
  role          text        NOT NULL,
  created_by    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  last_used_at  timestamptz,
  CONSTRAINT canvas_shares_token_uq  UNIQUE (token_hash),
  CONSTRAINT canvas_shares_token_ck  CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT canvas_shares_role_ck   CHECK (role IN ('viewer', 'commenter')),
  CONSTRAINT canvas_shares_expiry_ck CHECK (expires_at > created_at)
);
CREATE INDEX canvas_shares_document_idx ON canvas_shares (document_id, created_at DESC);
CREATE INDEX canvas_shares_creator_idx  ON canvas_shares (created_by);

-- A picture a saved version shows stays while the version exists.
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
      OR EXISTS (SELECT 1 FROM canvas_versions WHERE file_ids @> ARRAY[fid])
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_versions, canvas_threads, canvas_comments, canvas_comment_reads,
  canvas_exports, canvas_shares TO tatva_app, tatva_worker;
GRANT SELECT ON canvas_versions, canvas_threads, canvas_comments, canvas_comment_reads, canvas_exports, canvas_shares
  TO tatva_admin, tatva_ai;
