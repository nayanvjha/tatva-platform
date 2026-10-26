-- 0015 boards: phase MB-3 (roadmap A3 subset), TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/04 section 8.1,
-- DDL from 21-AI-MOODBOARD-PLAN/08 Part A.5 with these changes:
-- * board_items_source_ck: an `idea` or `own_photo` row may lose its source when the source is erased
--   (portfolio_image_id and file_id are ON DELETE SET NULL, and J-10 deletes an erased professional's
--   projects). The service requires the source on insert; a NULL source reads as `unavailable` with the
--   snapshot (Canvas rule 3, D-MB3-02). The other kinds keep the strict branch.
-- * board_shares.conversation_id references conversations (the table exists since 0010).
-- * ai_run_output_id and product_id have no foreign key yet (MB-8 and A5 add them).
-- The `board` message kind and `messages.card` are added here; the CHECKs that use the new enum value
-- are in 0016, because the migrator runs each file in one transaction and PostgreSQL cannot use an enum
-- value inside the transaction that added it (D-MB3-01).

CREATE TYPE board_privacy    AS ENUM ('private');
CREATE TYPE board_item_kind  AS ENUM ('idea', 'product', 'ai_design', 'own_photo', 'note', 'colour_swatch',
                                      'material_swatch', 'label');
CREATE TYPE board_share_kind AS ENUM ('conversation', 'link');

CREATE TABLE boards (
  id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id   uuid          NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name            text          NOT NULL,
  room_type       room_type,
  cover_item_id   uuid,
  cover_file_id   uuid          REFERENCES files(id) ON DELETE SET NULL,
  privacy         board_privacy NOT NULL DEFAULT 'private',
  made_with_ai    boolean       NOT NULL DEFAULT false,
  layout_version  integer       NOT NULL DEFAULT 0,                 -- A4 editor, unused until then
  last_edited_at  timestamptz   NOT NULL DEFAULT now(),
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  CONSTRAINT boards_name_ck CHECK (char_length(name) BETWEEN 1 AND 60)
);
CREATE INDEX boards_owner_idx ON boards (owner_user_id, last_edited_at DESC, id DESC) WHERE deleted_at IS NULL;

CREATE TABLE board_items (
  id                 uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id           uuid            NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  kind               board_item_kind NOT NULL,
  portfolio_image_id uuid            REFERENCES portfolio_images(id) ON DELETE SET NULL,
  product_id         uuid,                                          -- FK in the A5 migration
  ai_run_output_id   uuid,                                          -- FK in the MB-8 migration
  file_id            uuid            REFERENCES files(id) ON DELETE SET NULL,
  note_text          text,
  swatch             jsonb,                                         -- {hex, name}
  label_text         text,
  snapshot           jsonb           NOT NULL DEFAULT '{}'::jsonb,  -- {title, professional_name, placeholder_hash, w, h}
  layout             jsonb,                                         -- A4 only
  sort_order         integer         NOT NULL DEFAULT 0,
  added_by_user_id   uuid            NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at         timestamptz     NOT NULL DEFAULT now(),
  updated_at         timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT board_items_note_ck     CHECK (note_text IS NULL OR char_length(note_text) BETWEEN 1 AND 500),
  CONSTRAINT board_items_label_ck    CHECK (label_text IS NULL OR char_length(label_text) BETWEEN 1 AND 80),
  CONSTRAINT board_items_swatch_ck   CHECK (swatch IS NULL OR jsonb_typeof(swatch) = 'object'),
  CONSTRAINT board_items_snapshot_ck CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT board_items_sort_ck     CHECK (sort_order >= 0),
  CONSTRAINT board_items_source_ck   CHECK (
      (kind = 'idea')
   OR (kind = 'product'         AND product_id IS NOT NULL)
   OR (kind = 'ai_design'       AND ai_run_output_id IS NOT NULL)
   OR (kind = 'own_photo')
   OR (kind = 'note'            AND note_text IS NOT NULL)
   OR (kind IN ('colour_swatch', 'material_swatch') AND swatch IS NOT NULL)
   OR (kind = 'label'           AND label_text IS NOT NULL))
);
CREATE INDEX board_items_board_idx        ON board_items (board_id, sort_order, created_at);
CREATE INDEX board_items_image_idx        ON board_items (portfolio_image_id) WHERE portfolio_image_id IS NOT NULL;
-- "Already on this board": one source per board.
CREATE UNIQUE INDEX board_items_idea_uq    ON board_items (board_id, portfolio_image_id) WHERE portfolio_image_id IS NOT NULL;
CREATE UNIQUE INDEX board_items_product_uq ON board_items (board_id, product_id)         WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX board_items_ai_uq      ON board_items (board_id, ai_run_output_id)   WHERE ai_run_output_id IS NOT NULL;

ALTER TABLE boards ADD CONSTRAINT boards_cover_item_fkey
  FOREIGN KEY (cover_item_id) REFERENCES board_items(id) ON DELETE SET NULL;

CREATE TABLE board_shares (
  id              uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id        uuid             NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  kind            board_share_kind NOT NULL,
  conversation_id uuid             REFERENCES conversations(id) ON DELETE RESTRICT,
  token_hash      text,                                             -- link shares only (OD-12, not built)
  created_by      uuid             NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at      timestamptz      NOT NULL DEFAULT now(),
  revoked_at      timestamptz,
  CONSTRAINT board_shares_kind_ck CHECK (
      (kind = 'conversation' AND conversation_id IS NOT NULL AND token_hash IS NULL)
   OR (kind = 'link' AND token_hash ~ '^[0-9a-f]{64}$' AND conversation_id IS NULL))
);
CREATE UNIQUE INDEX board_shares_token_uq       ON board_shares (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX board_shares_board_idx             ON board_shares (board_id) WHERE revoked_at IS NULL;
CREATE INDEX board_shares_conversation_idx      ON board_shares (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE UNIQUE INDEX board_shares_conv_active_uq ON board_shares (board_id, conversation_id)
  WHERE kind = 'conversation' AND revoked_at IS NULL;

CREATE TRIGGER boards_set_updated_at      BEFORE UPDATE ON boards      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER board_items_set_updated_at BEFORE UPDATE ON board_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON boards, board_items, board_shares TO tatva_app, tatva_admin, tatva_worker;
GRANT SELECT ON boards, board_items TO tatva_ai;                    -- AI reads a board as context only with consent

-- A board shared into a conversation is a message of kind `board` carrying a snapshot card (21/08 C.2).
ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'board';
ALTER TABLE messages ADD COLUMN card jsonb;
