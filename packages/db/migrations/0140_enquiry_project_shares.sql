-- 0140 enquiry project shares (P2.5 design parity, screens 083 to 087). A homeowner, while starting an
-- enquiry, shares chosen parts of one of their home projects with that professional. Additive only.
--
-- No new grant. A shared board is a `board_shares` row of kind `conversation` (0015, read on B-06);
-- a shared plan is a `plan_shares` row of kind `conversation` (0053, read through
-- /plans/by-conversation). Those rows stay the only authority for what the professional may open,
-- so revoking either one (existing routes) is seen here at once. The brief has no conversation
-- grant of its own: it is a snapshot (`brief`, the project's PlanBrief at send), as a TB-3 brief
-- card is. `project_members` is not used: its professional role is the whole project (view, edit).
--
-- * `enquiry_project_shares`: one act of sharing into one conversation (the card and the
--   professional's "Shared with you" list read it), with the project name frozen at send.
-- * `enquiry_project_share_items`: the boards and plans of that act, each pointing at its share row.
-- * message kind `project_share`: the card, with `body` the plain line an older app shows (as `plan`,
--   0055). The migrator runs each file in one transaction, so the checks compare `kind::text`.
--
-- Rollback (forward-only migrator): a later migration DROPs both tables and restores
-- messages_card_ck as in 0065 and drops messages_project_share_ck; the enum value stays (unused).

ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'project_share';

ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck
  CHECK (card IS NULL OR kind::text IN ('board', 'brief', 'document', 'project_event', 'plan', 'redesign',
                                        'project_share'));

ALTER TABLE messages ADD CONSTRAINT messages_project_share_ck CHECK (
  kind::text <> 'project_share' OR (client_msg_id IS NOT NULL AND sender_user_id IS NOT NULL
                                    AND body IS NOT NULL AND char_length(body) >= 1
                                    AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                                    AND card->>'type' = 'project_share' AND card ? 'share_id'));

CREATE TABLE enquiry_project_shares (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid        NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  project_id      uuid        NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE,
  shared_by       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_name    text        NOT NULL,
  brief           jsonb,
  shared_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT enquiry_project_shares_name_ck  CHECK (char_length(project_name) BETWEEN 1 AND 120),
  CONSTRAINT enquiry_project_shares_brief_ck CHECK (
    brief IS NULL OR (jsonb_typeof(brief) = 'object' AND pg_column_size(brief) <= 16384))
);
CREATE INDEX enquiry_project_shares_conversation_idx ON enquiry_project_shares (conversation_id, shared_at);
CREATE INDEX enquiry_project_shares_project_idx      ON enquiry_project_shares (project_id);

CREATE TABLE enquiry_project_share_items (
  id             uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id       uuid    NOT NULL REFERENCES enquiry_project_shares(id) ON DELETE CASCADE,
  kind           text    NOT NULL,
  board_share_id uuid    REFERENCES board_shares(id) ON DELETE CASCADE,
  plan_share_id  uuid    REFERENCES plan_shares(id) ON DELETE CASCADE,
  title          text    NOT NULL,
  plan_version   integer,
  position       integer NOT NULL,
  CONSTRAINT enquiry_project_share_items_kind_ck  CHECK (kind IN ('board', 'plan')),
  CONSTRAINT enquiry_project_share_items_title_ck CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT enquiry_project_share_items_typed_ck CHECK (
       (kind = 'board' AND board_share_id IS NOT NULL AND plan_share_id IS NULL AND plan_version IS NULL)
    OR (kind = 'plan'  AND plan_share_id IS NOT NULL AND board_share_id IS NULL AND plan_version >= 1))
);
CREATE UNIQUE INDEX enquiry_project_share_items_position_uq ON enquiry_project_share_items (share_id, position);
CREATE INDEX enquiry_project_share_items_board_idx ON enquiry_project_share_items (board_share_id)
  WHERE board_share_id IS NOT NULL;
CREATE INDEX enquiry_project_share_items_plan_idx ON enquiry_project_share_items (plan_share_id)
  WHERE plan_share_id IS NOT NULL;
