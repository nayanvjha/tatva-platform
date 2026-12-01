-- 0104 design project memory (AI3-06 project-aware chat with engine tools,
-- TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md).
--
-- `design_project_memory`: what Tatva AI remembers about one workspace project, so the chat keeps
-- approved requirements across visits. One row per remembered line:
-- * `kind` is requirement, decision or rejected (something the member turned down).
-- * `text` is the member's own words after the personal-data strip, at most 300 characters.
-- * `source_turn_id` is the chat message that wrote it ("remember this"); null for a row the member
--   added from the "What Tatva remembers" list. It goes to NULL when the turn goes.
-- * `approved_by_member` is true only for a member action (their own "remember this" message or the
--   list's add button). The chat reads approved rows only.
-- * `removed_at` is set when the member removes a row; removed rows are never read again.
-- Personal data: the member's words. Account erasure deletes the rows (worker J-10) and they cascade
-- with the project and the user.
--
-- Additive only. Rollback: DROP TABLE design_project_memory (nothing else refers to it).

CREATE TABLE design_project_memory (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind               text        NOT NULL,
  text               text        NOT NULL,
  source_turn_id     uuid        REFERENCES workspace_turns(id) ON DELETE SET NULL,
  approved_by_member boolean     NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  removed_at         timestamptz,
  CONSTRAINT design_project_memory_kind_ck CHECK (kind IN ('requirement', 'decision', 'rejected')),
  CONSTRAINT design_project_memory_text_ck CHECK (char_length(text) BETWEEN 1 AND 300)
);
CREATE INDEX design_project_memory_project_idx
  ON design_project_memory (project_id, created_at DESC) WHERE removed_at IS NULL;
CREATE INDEX design_project_memory_user_idx ON design_project_memory (user_id);

-- The API reads, adds and removes (sets removed_at); the worker erases; staff read.
GRANT SELECT, INSERT, UPDATE ON design_project_memory TO tatva_app;
GRANT SELECT, DELETE ON design_project_memory TO tatva_worker;
GRANT SELECT ON design_project_memory TO tatva_admin;
