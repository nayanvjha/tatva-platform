-- 0029 AI message kind checks: Track B Part 3 (D-TB-29, D-TB-30). Widens messages_card_ck by name (drop
-- and re-add, as 0016 says) so a `brief` message may carry its card; `ai_image` stays without a card
-- until TB-5 widens it again. A brief message has a sender, a client_msg_id, no body and an object card
-- that names itself as a brief.
ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck CHECK (card IS NULL OR kind IN ('board', 'brief'));
ALTER TABLE messages ADD CONSTRAINT messages_brief_ck CHECK (
  kind <> 'brief' OR (sender_user_id IS NOT NULL AND client_msg_id IS NOT NULL AND body IS NULL
                      AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                      AND card->>'type' = 'brief'));
