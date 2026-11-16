-- 0054 plan comments (BF-140 running DS-060). The people on a plan (owner, editors, commenters) leave
-- comments pinned to an element (wall, opening, room, furniture), to a point on a level, or to the
-- plan as a whole. A thread keeps the version it was made on and the element's centre, so it stays
-- readable as an orphan when a later version removes the element (never deleted automatically).
-- Replies are one level deep. A removed comment keeps its row with no body ("Comment removed").
-- `report_target` and `moderation_target` gain `plan_comment`, so a reader can report a comment
-- through the safety module. The migrator runs each file in one transaction and a value added with
-- ALTER TYPE ... ADD VALUE cannot be used in that transaction, so nothing below names the new value.
-- Forward-only, additive.

ALTER TYPE report_target     ADD VALUE IF NOT EXISTS 'plan_comment';
ALTER TYPE moderation_target ADD VALUE IF NOT EXISTS 'plan_comment';

CREATE TABLE plan_threads (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id           uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  made_on_version   integer     NOT NULL,
  anchor_kind       text        NOT NULL,
  element_kind      text,
  element_id        text,
  level_id          text,
  x_mm              integer,
  y_mm              integer,
  created_by        uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  resolved_at       timestamptz,
  resolved_by       uuid        REFERENCES users(id) ON DELETE SET NULL,
  last_activity_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_threads_version_ck CHECK (made_on_version >= 1),
  CONSTRAINT plan_threads_anchor_ck CHECK (
      (anchor_kind = 'element' AND element_kind IN ('wall', 'opening', 'room', 'furniture')
         AND element_id IS NOT NULL AND char_length(element_id) BETWEEN 1 AND 80)
   OR (anchor_kind = 'point' AND element_kind IS NULL AND element_id IS NULL
         AND x_mm IS NOT NULL AND y_mm IS NOT NULL)
   OR (anchor_kind = 'plan' AND element_kind IS NULL AND element_id IS NULL AND level_id IS NULL
         AND x_mm IS NULL AND y_mm IS NULL)),
  CONSTRAINT plan_threads_level_ck CHECK (level_id IS NULL OR char_length(level_id) BETWEEN 1 AND 80),
  CONSTRAINT plan_threads_resolved_ck CHECK (resolved_by IS NULL OR resolved_at IS NOT NULL)
);
CREATE INDEX plan_threads_plan_idx ON plan_threads (plan_id, resolved_at, last_activity_at DESC);

CREATE TABLE plan_comments (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       uuid        NOT NULL REFERENCES plan_threads(id) ON DELETE CASCADE,
  author_user_id  uuid        REFERENCES users(id) ON DELETE SET NULL,
  body            text,
  mentions        uuid[]      NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  edited_at       timestamptz,
  deleted_at      timestamptz,
  hidden_at       timestamptz,
  CONSTRAINT plan_comments_body_ck CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT plan_comments_removed_ck CHECK (deleted_at IS NULL OR body IS NULL),
  CONSTRAINT plan_comments_mentions_ck CHECK (cardinality(mentions) <= 20)
);
CREATE INDEX plan_comments_thread_idx ON plan_comments (thread_id, created_at);
CREATE INDEX plan_comments_author_idx ON plan_comments (author_user_id) WHERE author_user_id IS NOT NULL;

CREATE TABLE plan_comment_reads (
  plan_id       uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at  timestamptz NOT NULL,
  PRIMARY KEY (plan_id, user_id)
);

-- The API reads and writes behind `planAccess`; staff read for moderation and may hide a comment
-- after a decision (DS-066); the worker erases a person's comment text and read state.
GRANT SELECT, INSERT, UPDATE ON plan_threads, plan_comments, plan_comment_reads TO tatva_app;
GRANT SELECT ON plan_threads, plan_comments, plan_comment_reads TO tatva_admin;
GRANT UPDATE (hidden_at) ON plan_comments TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON plan_threads, plan_comments, plan_comment_reads TO tatva_worker;
