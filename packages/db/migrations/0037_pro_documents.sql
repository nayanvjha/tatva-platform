-- 0037 professional documents (Track B Part 11, TB11.1; TATVA-DOCS/17-BUILD-ROADMAP/phases/TB11-PLAN.md section 3,
-- D-TB-100). A professional drafts a client brief, a quotation or a client update inside one conversation, edits
-- it and sends it as a `document` card. The migrator runs each file in one transaction, and a value added with
-- ALTER TYPE ... ADD VALUE cannot be used as an enum value in the transaction that adds it, so the message checks
-- below compare `kind::text` with text literals and never name 'document' as a message_kind. Forward-only,
-- additive. Takes the gap left for Track B (0038 is TC-15's).

ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'document';

CREATE TYPE pro_tool AS ENUM ('client_brief', 'quotation', 'client_update');

-- One row per draft. `body` is the professional's document (contracts `ProDocumentBody` for the tool); the AI's
-- draft is copied into it once, from `ai_run_id`, and every later change is the professional's. A sent row is
-- locked: `sent_message_id` names the card. A new version copies a sent row and names it in
-- `replaces_document_id`. Drafts are visible to their author only; the other side sees the card snapshot.
CREATE TABLE pro_documents (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id       uuid        NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
  author_user_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool                  pro_tool    NOT NULL,
  version               integer     NOT NULL DEFAULT 1,
  title                 text        NOT NULL,
  body                  jsonb       NOT NULL,
  ai_run_id             uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  made_with_ai          boolean     NOT NULL DEFAULT false,
  figures_removed       boolean     NOT NULL DEFAULT false,
  replaces_document_id  uuid        REFERENCES pro_documents(id) ON DELETE SET NULL,
  sent_message_id       uuid        REFERENCES messages(id) ON DELETE SET NULL,
  sent_at               timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  CONSTRAINT pro_documents_title_ck   CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT pro_documents_body_ck    CHECK (jsonb_typeof(body) = 'object'),
  CONSTRAINT pro_documents_version_ck CHECK (version BETWEEN 1 AND 99),
  CONSTRAINT pro_documents_sent_ck    CHECK (sent_message_id IS NULL OR sent_at IS NOT NULL)
);
CREATE UNIQUE INDEX pro_documents_run_uq ON pro_documents (ai_run_id) WHERE ai_run_id IS NOT NULL;
CREATE INDEX pro_documents_author_idx ON pro_documents (author_user_id, conversation_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER pro_documents_set_updated_at BEFORE UPDATE ON pro_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A `document` message carries its card, as `board` and `brief` do (0016, 0029: drop and re-add by name).
ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck
  CHECK (card IS NULL OR kind::text IN ('board', 'brief', 'document'));
ALTER TABLE messages ADD CONSTRAINT messages_document_ck CHECK (
  kind::text <> 'document' OR (sender_user_id IS NOT NULL AND client_msg_id IS NOT NULL AND body IS NULL
                               AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                               AND card->>'type' = 'document'));

-- As design_projects (0026): the API reads and writes its own rows behind the author predicate; the worker
-- erases with the account; staff read for support through reports only.
GRANT SELECT, INSERT, UPDATE, DELETE ON pro_documents TO tatva_app, tatva_admin, tatva_worker;
