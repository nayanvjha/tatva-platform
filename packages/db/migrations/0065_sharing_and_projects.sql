-- 0065 sharing and projects (EC-018, TATVA-DOCS/36 Prompt 018; D-EC-15, D-EC-1801 to D-EC-1809).
--
-- The first stage of sharing room redesigns and of the homeowner's project page:
-- * `redesign_shares`: one chosen version of a room redesign shared either as a view-only link
--   (kind `link`: only the sha256 of a 32-byte random token is kept, and the link always expires,
--   D-EC-1802) or into one conversation with a professional (kind `conversation`, D-EC-1804). A share
--   names one version, so the person who opens it sees that version only (spec 12.10 rule 4).
--   Revoking sets `revoked_at`; the row stays for the owner's history. Rows go with the project.
-- * `message_kind` value `redesign`: the message a "send to a professional" posts. `body` holds the
--   plain line every app shows ("{first name} sent a room design: {title}. Open it on the web: ...");
--   `card` keeps the snapshot (project, share, version number, made with AI) for a later card.
--   The migrator runs each file in one transaction, so the checks compare `kind::text` and never
--   name the new value as a message_kind (as 0055).
-- * `design_projects` gains the named approval of one redesign version (D-EC-1806): who approved,
--   which version and when. Only a person approves; the API has no AI path to these columns.
-- * `home_project_steps`: the checklist of a homeowner's project (EC-J-06, D-EC-1808): a step, who
--   does it in the owner's own words, an optional date the owner typed (Tatva never invents one), and
--   who ticked it done and when.
--
-- Account deletion (worker J-10): design projects are deleted first, which removes their shares;
-- `redesign_shares.created_by`, `home_project_steps.created_by` and `done_by` cascade or clear with
-- the account; `design_projects.approved_by_user_id` is the owner's own id and goes with the project.
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one in this order, losing only the rows and columns added here:
--   DROP TABLE home_project_steps, redesign_shares;
--   ALTER TABLE design_projects DROP COLUMN approved_redesign_version_id,
--     DROP COLUMN approved_by_user_id, DROP COLUMN approved_at;
--   DELETE FROM messages WHERE kind::text = 'redesign'; then restore messages_card_ck as in 0055 and
--   drop messages_redesign_ck. The enum value stays (Postgres cannot drop one), unused.
-- Every existing column and row is untouched.

ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'redesign';

ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck
  CHECK (card IS NULL OR kind::text IN ('board', 'brief', 'document', 'project_event', 'plan', 'redesign'));

ALTER TABLE messages ADD CONSTRAINT messages_redesign_ck CHECK (
  kind::text <> 'redesign' OR (client_msg_id IS NOT NULL AND sender_user_id IS NOT NULL
                               AND body IS NOT NULL AND char_length(body) >= 1
                               AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                               AND card->>'type' = 'redesign' AND card ? 'project_id'
                               AND card ? 'share_id' AND card ? 'version_id'));

CREATE TABLE redesign_shares (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  version_id       uuid        NOT NULL REFERENCES redesign_versions(id) ON DELETE CASCADE,
  kind             text        NOT NULL CHECK (kind IN ('link', 'conversation')),
  token_hash       text,
  conversation_id  uuid        REFERENCES conversations(id) ON DELETE RESTRICT,
  expires_at       timestamptz,
  created_by       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  CONSTRAINT redesign_shares_token_ck CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  -- A link always has a token and an end date; a conversation share has neither.
  CONSTRAINT redesign_shares_kind_ck CHECK (
    (kind = 'link' AND token_hash IS NOT NULL AND expires_at IS NOT NULL AND conversation_id IS NULL)
    OR (kind = 'conversation' AND token_hash IS NULL AND expires_at IS NULL AND conversation_id IS NOT NULL)),
  CONSTRAINT redesign_shares_revoked_ck CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE UNIQUE INDEX redesign_shares_token_uq ON redesign_shares (token_hash) WHERE token_hash IS NOT NULL;
-- One live share of a version per conversation, so sending again reuses it.
CREATE UNIQUE INDEX redesign_shares_conversation_uq ON redesign_shares (version_id, conversation_id)
  WHERE kind = 'conversation' AND revoked_at IS NULL;
CREATE INDEX redesign_shares_project_idx ON redesign_shares (project_id, created_at DESC);

ALTER TABLE design_projects
  ADD COLUMN approved_redesign_version_id uuid        REFERENCES redesign_versions(id) ON DELETE SET NULL,
  ADD COLUMN approved_by_user_id          uuid        REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN approved_at                  timestamptz,
  ADD CONSTRAINT design_projects_approval_ck CHECK (
    (approved_redesign_version_id IS NULL) = (approved_at IS NULL)
    AND (approved_redesign_version_id IS NULL OR approved_by_user_id IS NOT NULL));

CREATE TABLE home_project_steps (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid        NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE,
  position    integer     NOT NULL CHECK (position >= 0),
  title       text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  who         text        CHECK (who IS NULL OR char_length(who) BETWEEN 1 AND 60),
  due_on      date,
  done_at     timestamptz,
  done_by     uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_by  uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT home_project_steps_done_ck CHECK (done_at IS NOT NULL OR done_by IS NULL)
);
CREATE INDEX home_project_steps_project_idx ON home_project_steps (project_id, position, created_at);

GRANT SELECT, INSERT, UPDATE ON redesign_shares TO tatva_app;
GRANT SELECT, DELETE ON redesign_shares TO tatva_admin, tatva_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON home_project_steps TO tatva_app;
GRANT SELECT, DELETE ON home_project_steps TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON home_project_steps TO tatva_worker;
