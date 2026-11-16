-- 0055 plan message kind (BF-140 running DS-061). A homeowner sends a saved plan into a conversation
-- with a professional: a `plan_shares` row of kind `conversation` (0053) and a `plan` card message. The
-- card is a snapshot (plan id, share id, title, version, room count, area, status); never the scene.
-- `body` holds the plain line an app without the plan card shows instead (as `project_event`, 0040).
-- The migrator runs each file in one transaction, so the checks below compare `kind::text` and never
-- name the new value as a message_kind. Forward-only, additive.

ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'plan';

ALTER TABLE messages DROP CONSTRAINT messages_card_ck;
ALTER TABLE messages ADD CONSTRAINT messages_card_ck
  CHECK (card IS NULL OR kind::text IN ('board', 'brief', 'document', 'project_event', 'plan'));

ALTER TABLE messages ADD CONSTRAINT messages_plan_ck CHECK (
  kind::text <> 'plan' OR (client_msg_id IS NOT NULL AND sender_user_id IS NOT NULL
                           AND body IS NOT NULL AND char_length(body) >= 1
                           AND card IS NOT NULL AND jsonb_typeof(card) = 'object'
                           AND card->>'type' = 'plan' AND card ? 'plan_id' AND card ? 'share_id'));
