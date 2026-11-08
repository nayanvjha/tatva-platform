-- 0040 project record message kind (Track A, Project Record Part 1, PR1.1; TATVA-DOCS/17-BUILD-ROADMAP/phases/
-- PROJECT-RECORD-PART-1, D-PR1-04, D-PR1-05). A change to a project (an estimate sent, accepted or declined, a
-- change sent, a project cancelled) is posted into the pair's conversation as a `project_event` card. The
-- migrator runs each file in one transaction, and a value added with ALTER TYPE ... ADD VALUE cannot be used as
-- an enum value in the transaction that adds it, so the message checks below compare `kind::text` with text
-- literals and never name the new value as a message_kind (as 0037 did). Forward-only, additive. The tables are
-- in 0041.

ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'project_event';

-- A `project_event` message carries its card, as `board`, `brief` and `document` do (drop and re-add by name).
ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck
  CHECK (card IS NULL OR kind::text IN ('board', 'brief', 'document', 'project_event'));

-- The card points at its project event. `body` is the plain line an older build shows instead of the card
-- (D-PR1-05). `sender_user_id` is the person who acted; it is NULL for an event the system made (a project
-- cancelled because the professional closed their account), so it is not required here.
ALTER TABLE messages ADD CONSTRAINT messages_project_event_ck CHECK (
  kind::text <> 'project_event' OR (client_msg_id IS NOT NULL AND body IS NOT NULL AND char_length(body) >= 1
                                    AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                                    AND card->>'type' = 'project_event' AND card ? 'event_id'));
