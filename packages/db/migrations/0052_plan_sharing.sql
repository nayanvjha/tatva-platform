-- 0052 plan sharing (BF-140 running DS-059, 32-AI-DESIGN-STUDIO IMPLEMENTATION-PROMPTS PHASE-16). A plan
-- owner shares a plan two ways: a view-only link (an unguessable token, only its sha256 hex kept,
-- revocable, optional expiry) and an invitation by phone number to a role (editor, commenter, viewer).
-- `plan_shares` follows `board_shares` (0015): a row per share, `revoked_at` keeps history, and kind
-- `conversation` is the slot DS-061 uses to send a plan into a conversation. Plans are shared, not
-- home projects (D-DS row). An invite to a number with no account keeps only the phone hash (the auth
-- module's HMAC, so a later sign-in can match it) and the last four digits; Tatva sends no SMS.
-- 0050 and 0051 are BF-092's reservations (RESERVATIONS.md). Forward-only, additive.

CREATE TABLE plan_shares (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id          uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  kind             text        NOT NULL,
  token_hash       text,
  conversation_id  uuid        REFERENCES conversations(id) ON DELETE RESTRICT,
  expires_at       timestamptz,
  created_by       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  CONSTRAINT plan_shares_kind_ck CHECK (
      (kind = 'link' AND token_hash ~ '^[0-9a-f]{64}$' AND conversation_id IS NULL)
   OR (kind = 'conversation' AND conversation_id IS NOT NULL AND token_hash IS NULL AND expires_at IS NULL))
);
CREATE UNIQUE INDEX plan_shares_token_uq        ON plan_shares (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX plan_shares_plan_idx               ON plan_shares (plan_id) WHERE revoked_at IS NULL;
CREATE INDEX plan_shares_conversation_idx       ON plan_shares (conversation_id) WHERE conversation_id IS NOT NULL;

CREATE TABLE plan_members (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id              uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  user_id              uuid        REFERENCES users(id) ON DELETE CASCADE,
  invited_phone_hash   text,
  invited_phone_last4  text,
  role                 text        NOT NULL,
  status               text        NOT NULL DEFAULT 'invited',
  invited_by           uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  responded_at         timestamptz,
  removed_at           timestamptz,
  CONSTRAINT plan_members_role_ck   CHECK (role IN ('editor', 'commenter', 'viewer')),
  CONSTRAINT plan_members_status_ck CHECK (status IN ('invited', 'active', 'declined', 'removed', 'left')),
  CONSTRAINT plan_members_who_ck    CHECK (user_id IS NOT NULL OR invited_phone_hash IS NOT NULL),
  CONSTRAINT plan_members_hash_ck   CHECK (invited_phone_hash IS NULL OR invited_phone_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT plan_members_last4_ck  CHECK (invited_phone_last4 IS NULL OR invited_phone_last4 ~ '^[0-9]{4}$')
);
CREATE UNIQUE INDEX plan_members_user_uq  ON plan_members (plan_id, user_id)
  WHERE user_id IS NOT NULL AND status IN ('invited', 'active');
CREATE UNIQUE INDEX plan_members_phone_uq ON plan_members (plan_id, invited_phone_hash)
  WHERE invited_phone_hash IS NOT NULL AND status IN ('invited', 'active');
CREATE INDEX plan_members_member_idx      ON plan_members (user_id) WHERE status IN ('invited', 'active');
CREATE INDEX plan_members_pending_idx     ON plan_members (invited_phone_hash)
  WHERE user_id IS NULL AND status = 'invited';

-- The API reads and writes shares and members behind `planAccess`; staff read them for moderation
-- (DS-066); the worker erases them with an account (and with a plan, through the cascade).
GRANT SELECT, INSERT, UPDATE ON plan_shares, plan_members TO tatva_app;
GRANT SELECT ON plan_shares, plan_members TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON plan_shares, plan_members TO tatva_worker;
