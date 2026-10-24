-- 0010 messaging: migration batch M7 (P9 and P12, P9-PLAN §4).
-- `conversations` and `messages` as 07-TATVA-MVP-DATABASE §3.9 (DDL lines 2425 to 2470, indexes 2789 to 2797),
-- one conversation per homeowner and professional pair (ENQUIRY-003), the state model new, active, declined,
-- closed (ENQUIRY-001). Changes from 07:
-- * `message_kind` carries `call_link` now, because P12 ships with P9 (D-P12-01). A call link is stored in
--   `body` (at most 500 characters) and, like text, needs a sender and a `client_msg_id` (D-P12-02).
-- * No `message_attachments`: images in messages are cut (MVP-D-119, D-P9-10); the table arrives with them.
-- * `moderation_hidden_at` is created but not set before P10 and P14 (D-P9-07).
-- Messages are kept when a member leaves (retention KEEP); J-10 closes the conversation (07 line 3471).

CREATE TYPE conversation_origin    AS ENUM ('enquiry', 'consultation');
CREATE TYPE conversation_status    AS ENUM ('new', 'active', 'declined', 'closed');
CREATE TYPE message_kind           AS ENUM ('text', 'system', 'call_link');
CREATE TYPE enquiry_decline_reason AS ENUM ('not_my_service', 'outside_service_area', 'fully_booked',
                                            'project_size_mismatch', 'other');

CREATE TABLE conversations (
  id                                uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  homeowner_user_id                 uuid                   NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  professional_id                   uuid                   NOT NULL REFERENCES professionals(id) ON DELETE RESTRICT,
  origin                            conversation_origin    NOT NULL DEFAULT 'enquiry',
  status                            conversation_status    NOT NULL DEFAULT 'new',
  category_id                       uuid                   REFERENCES categories(id) ON DELETE RESTRICT,
  locality_id                       uuid                   REFERENCES localities(id) ON DELETE RESTRICT,
  declined_at                       timestamptz,
  declined_reason_code              enquiry_decline_reason,
  declined_note                     text,
  reopened_at                       timestamptz,
  first_reply_at                    timestamptz,
  last_message_at                   timestamptz,
  homeowner_last_read_message_id    uuid,
  professional_last_read_message_id uuid,
  closed_at                         timestamptz,
  created_at                        timestamptz            NOT NULL DEFAULT now(),
  updated_at                        timestamptz            NOT NULL DEFAULT now(),
  CONSTRAINT conversations_pair_uq UNIQUE (homeowner_user_id, professional_id),
  CONSTRAINT conversations_new_ck      CHECK (status <> 'new' OR first_reply_at IS NULL),
  CONSTRAINT conversations_active_ck   CHECK (status <> 'active' OR first_reply_at IS NOT NULL),
  CONSTRAINT conversations_declined_ck CHECK (status <> 'declined'
                                              OR (declined_at IS NOT NULL AND declined_reason_code IS NOT NULL)),
  CONSTRAINT conversations_closed_ck   CHECK (status <> 'closed' OR closed_at IS NOT NULL),
  CONSTRAINT conversations_decline_before_reply_ck CHECK (declined_at IS NULL OR first_reply_at IS NULL
                                                          OR declined_at <= first_reply_at),
  CONSTRAINT conversations_note_ck     CHECK (declined_note IS NULL OR char_length(declined_note) BETWEEN 1 AND 500)
);

CREATE TABLE messages (
  id                   uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id      uuid         NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
  sender_user_id       uuid         REFERENCES users(id) ON DELETE RESTRICT,
  kind                 message_kind NOT NULL DEFAULT 'text',
  body                 text,
  client_msg_id        uuid,
  system_event         jsonb,
  moderation_hidden_at timestamptz,
  created_at           timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT messages_body_len_ck  CHECK (body IS NULL OR char_length(body) <= 4000),
  CONSTRAINT messages_text_ck      CHECK (kind NOT IN ('text', 'call_link')
                                          OR (sender_user_id IS NOT NULL AND client_msg_id IS NOT NULL
                                              AND body IS NOT NULL AND char_length(body) >= 1)),
  CONSTRAINT messages_system_ck    CHECK (kind <> 'system'
                                          OR (sender_user_id IS NULL AND system_event IS NOT NULL AND body IS NULL)),
  CONSTRAINT messages_call_link_ck CHECK (kind <> 'call_link' OR char_length(body) <= 500),
  CONSTRAINT messages_event_ck     CHECK (system_event IS NULL OR jsonb_typeof(system_event) = 'object')
);

ALTER TABLE conversations ADD CONSTRAINT conversations_ho_last_read_fk
  FOREIGN KEY (homeowner_last_read_message_id) REFERENCES messages(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD CONSTRAINT conversations_pro_last_read_fk
  FOREIGN KEY (professional_last_read_message_id) REFERENCES messages(id) ON DELETE SET NULL;

-- Inbox per side, newest activity first; the professional's "New enquiries", oldest first (MVP-D-051).
CREATE INDEX conversations_pro_idx         ON conversations (professional_id, last_message_at DESC);
CREATE INDEX conversations_ho_idx          ON conversations (homeowner_user_id, last_message_at DESC);
CREATE INDEX conversations_new_enquiry_idx ON conversations (professional_id, created_at) WHERE status = 'new';
-- History pages and since polls (08 §2.11); one message per sender and client_msg_id (replays, 08 line 291).
CREATE INDEX messages_conv_idx             ON messages (conversation_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX messages_idem_uq       ON messages (sender_user_id, client_msg_id) WHERE client_msg_id IS NOT NULL;
-- L-20 (messages per hour per sender) and J-10 find a member's messages.
CREATE INDEX messages_sender_idx           ON messages (sender_user_id, created_at DESC) WHERE sender_user_id IS NOT NULL;

CREATE TRIGGER conversations_set_updated_at BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The API creates and updates conversations and adds messages; messages are never edited by the app.
-- The worker closes conversations and erases rows (J-10). Staff read only (MSG-017 arrives with P14).
GRANT SELECT, INSERT, UPDATE ON conversations TO tatva_app, tatva_worker;
GRANT DELETE ON conversations TO tatva_worker;
GRANT SELECT ON conversations TO tatva_admin;
GRANT SELECT, INSERT ON messages TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON messages TO tatva_worker;
GRANT SELECT ON messages TO tatva_admin;
