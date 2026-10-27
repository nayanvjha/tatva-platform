-- 0016 board messages: phase MB-3 (D-MB3-01). A separate file so 0015's new `board` value of message_kind is
-- committed before a constraint may use it (each migration file runs in its own transaction, migrator.ts).
-- A board message has a sender, a client_msg_id, no body and an object card; a card appears on no other kind.
-- MB-9 widens messages_card_ck to add `brief` and `ai_image` (drop and re-add by name, conventions section 2).
ALTER TABLE messages ADD CONSTRAINT messages_board_ck CHECK (
  kind <> 'board' OR (sender_user_id IS NOT NULL AND client_msg_id IS NOT NULL AND body IS NULL
                      AND card IS NOT NULL AND jsonb_typeof(card) = 'object'));
ALTER TABLE messages ADD CONSTRAINT messages_card_ck CHECK (card IS NULL OR kind IN ('board'));
