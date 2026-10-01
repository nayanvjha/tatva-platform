-- 0002 auth, sessions and consent: first part of migration batch M2 (spec v1.1 §7, P3 day 6).
-- otp_challenges and sessions exactly as 07-TATVA-MVP-DATABASE v1.1 §6. sessions.token_hash holds the
-- SHA-256 of the opaque bearer token kept in the device keychain (MVP-D-114); the platform column
-- carries android or ios for app sessions. Data requests and notifications follow in a later migration.

CREATE TYPE otp_purpose     AS ENUM ('sign_in', 'step_up');
CREATE TYPE client_platform AS ENUM ('web', 'android', 'ios');
CREATE TYPE delivery_status AS ENUM ('queued', 'sent', 'failed', 'suppressed');
CREATE TYPE consent_action  AS ENUM ('given', 'withdrawn');
CREATE TYPE consent_channel AS ENUM ('app', 'website');

CREATE TABLE otp_challenges (
  id             uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_hash     text            NOT NULL,
  purpose        otp_purpose     NOT NULL DEFAULT 'sign_in',
  user_id        uuid            REFERENCES users(id) ON DELETE CASCADE,
  step_up_action text,
  code_hash      text            NOT NULL,
  attempts       smallint        NOT NULL DEFAULT 0,
  ip             inet,
  sms_status     delivery_status NOT NULL DEFAULT 'queued',
  provider_ref   text,
  expires_at     timestamptz     NOT NULL,
  consumed_at    timestamptz,
  locked_until   timestamptz,
  created_at     timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT otp_attempts_ck CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT otp_expiry_ck   CHECK (expires_at > created_at),
  CONSTRAINT otp_step_up_ck  CHECK (purpose <> 'step_up' OR (user_id IS NOT NULL AND step_up_action IS NOT NULL))
);

CREATE TABLE sessions (
  id             uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash     text            NOT NULL,
  platform       client_platform NOT NULL DEFAULT 'web',
  app_version    text,
  user_agent     text,
  ip             inet,
  expires_at     timestamptz     NOT NULL,
  last_seen_at   timestamptz,
  revoked_at     timestamptz,
  revoked_reason text,
  created_at     timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT sessions_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT sessions_token_hash_ck CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT sessions_expiry_ck     CHECK (expires_at > created_at)
);

-- A decline is not stored: the pending_consent user row is hard-deleted instead (MVP-D-050).
CREATE TABLE consents (
  id         uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid            NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  notice_id  uuid            NOT NULL REFERENCES legal_notices(id) ON DELETE RESTRICT,
  purposes   text[]          NOT NULL,
  action     consent_action  NOT NULL,
  channel    consent_channel NOT NULL DEFAULT 'app',
  ip         inet,
  user_agent text,
  created_at timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT consents_purposes_ck CHECK (cardinality(purposes) >= 1)
);

CREATE INDEX otp_phone_created_idx    ON otp_challenges (phone_hash, created_at DESC);
CREATE INDEX otp_ip_created_idx       ON otp_challenges (ip, created_at DESC);
CREATE INDEX otp_created_idx          ON otp_challenges (created_at);
CREATE INDEX otp_user_idx             ON otp_challenges (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX sessions_user_active_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expires_idx     ON sessions (expires_at);
CREATE INDEX consents_user_idx        ON consents (user_id, created_at DESC);
CREATE INDEX consents_notice_idx      ON consents (notice_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON otp_challenges, sessions, consents TO tatva_app, tatva_admin, tatva_worker;
-- Consents are proof of consent: append-only for every application role.
REVOKE UPDATE, DELETE, TRUNCATE ON consents FROM tatva_app, tatva_admin, tatva_worker;
