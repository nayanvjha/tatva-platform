-- 0001 foundation: migration batch M1 (TATVA_DEVELOPMENT_SPECIFICATION v1.1 §7, P1).
-- Content copied from 07-TATVA-MVP-DATABASE v1.1 §6 (DDL tested on PostgreSQL 16.14) for the M1 tables only:
-- users, user_roles, staff, staff_sessions, settings, audit_log, idempotency_keys, legal_notices, analytics_events.
-- Enum types are created with the first table that uses them (later batches add their own).
-- No row-level security in the MVP (MVP-D-104): ownership is enforced in queries plus IDOR tests.
-- Forward-only. Never edit this file after it has been applied anywhere; add a new migration instead.

-- 0. Extensions
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Group roles (NOLOGIN; login users come from Terraform and Secrets Manager and are granted membership)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_app')    THEN CREATE ROLE tatva_app NOLOGIN;    END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_admin')  THEN CREATE ROLE tatva_admin NOLOGIN;  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_worker') THEN CREATE ROLE tatva_worker NOLOGIN; END IF;
END $$;

-- 2. Enum types used by M1
CREATE TYPE user_role               AS ENUM ('homeowner', 'professional');
CREATE TYPE user_status             AS ENUM ('pending_consent', 'active', 'suspended', 'deletion_pending', 'deleted');
CREATE TYPE staff_role              AS ENUM ('ops', 'support', 'super_admin');
CREATE TYPE staff_status            AS ENUM ('invited', 'active', 'disabled');
CREATE TYPE legal_notice_kind       AS ENUM ('privacy', 'terms');
-- Single sanction catalogue (MVP-D-073); users.suspension_reason_code uses the suspension subset.
CREATE TYPE moderation_reason_code  AS ENUM ('spam', 'abuse', 'fake', 'copyright', 'inappropriate', 'unsafe_image', 'no_violation',
                                             'fake_identity', 'copyright_repeat', 'fraud_suspected', 'verification_revoked', 'other');
CREATE TYPE actor_type              AS ENUM ('user', 'staff', 'system');
CREATE TYPE analytics_source        AS ENUM ('server', 'client');
CREATE TYPE analytics_actor         AS ENUM ('user', 'guest', 'staff', 'system');
CREATE TYPE analytics_forward_state AS ENUM ('pending', 'sent', 'never', 'held');

-- 3. Tables
CREATE TABLE users (
  id                            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  phone                         text,
  name                          text,
  email                         citext,
  email_verified_at             timestamptz,
  email_verification_token_hash text,
  email_verification_expires_at timestamptz,
  city_slug                     text         NOT NULL DEFAULT 'gurugram',
  active_role                   user_role,
  status                        user_status  NOT NULL DEFAULT 'pending_consent',
  suspended_at                  timestamptz,
  suspension_reason_code        moderation_reason_code,
  locale                        text         NOT NULL DEFAULT 'en-IN',
  push_quiet_hours              boolean      NOT NULL DEFAULT true,
  homeowner_onboarded_at        timestamptz,
  contact_warning_seen_at       timestamptz,
  last_seen_at                  timestamptz,
  created_at                    timestamptz  NOT NULL DEFAULT now(),
  updated_at                    timestamptz  NOT NULL DEFAULT now(),
  deleted_at                    timestamptz,
  CONSTRAINT users_phone_e164_ck     CHECK (phone IS NULL OR phone ~ '^\+91[0-9]{10}$'),
  CONSTRAINT users_phone_present_ck  CHECK (status = 'deleted' OR phone IS NOT NULL),
  CONSTRAINT users_deleted_erased_ck CHECK (status <> 'deleted' OR (phone IS NULL AND name IS NULL AND email IS NULL AND deleted_at IS NOT NULL)),
  CONSTRAINT users_name_len_ck       CHECK (name IS NULL OR char_length(name) BETWEEN 2 AND 60),
  CONSTRAINT users_suspended_ck      CHECK (status <> 'suspended' OR (suspended_at IS NOT NULL AND suspension_reason_code IS NOT NULL)),
  CONSTRAINT users_suspension_reason_ck CHECK (suspension_reason_code IS NULL OR suspension_reason_code IN
                                         ('fake_identity', 'abuse', 'spam', 'copyright_repeat', 'fraud_suspected', 'verification_revoked', 'other')),
  CONSTRAINT users_pending_consent_ck CHECK (status <> 'pending_consent' OR (name IS NULL AND email IS NULL AND active_role IS NULL)),
  CONSTRAINT users_email_verified_ck CHECK (email_verified_at IS NULL OR email IS NOT NULL),
  CONSTRAINT users_email_token_pair_ck CHECK ((email_verification_token_hash IS NULL) = (email_verification_expires_at IS NULL)),
  CONSTRAINT users_email_token_ck    CHECK (email_verification_token_hash IS NULL OR (email IS NOT NULL AND email_verification_token_hash ~ '^[0-9a-f]{64}$')),
  CONSTRAINT users_city_ck           CHECK (city_slug = 'gurugram')
);

CREATE TABLE user_roles (
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       user_role   NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE staff (
  id                    uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 citext       NOT NULL,
  name                  text         NOT NULL,
  role                  staff_role   NOT NULL,
  status                staff_status NOT NULL DEFAULT 'invited',
  password_hash         text,
  totp_secret_encrypted bytea,
  totp_key_version      smallint,
  totp_enrolled_at      timestamptz,
  totp_last_step        bigint,
  invite_token_hash     text,
  invite_expires_at     timestamptz,
  invited_by_staff_id   uuid         REFERENCES staff(id) ON DELETE RESTRICT,
  failed_logins         smallint     NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  disabled_at           timestamptz,
  created_at            timestamptz  NOT NULL DEFAULT now(),
  updated_at            timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT staff_email_uq UNIQUE (email),
  CONSTRAINT staff_active_password_ck CHECK (status <> 'active' OR password_hash IS NOT NULL),
  CONSTRAINT staff_active_totp_ck     CHECK (status <> 'active' OR totp_enrolled_at IS NOT NULL),
  CONSTRAINT staff_password_argon2_ck CHECK (password_hash IS NULL OR password_hash LIKE '$argon2id$%'),
  CONSTRAINT staff_totp_key_ck        CHECK ((totp_secret_encrypted IS NULL) = (totp_key_version IS NULL)),
  CONSTRAINT staff_totp_enrolled_ck   CHECK (totp_enrolled_at IS NULL OR totp_secret_encrypted IS NOT NULL),
  CONSTRAINT staff_disabled_ck        CHECK (status <> 'disabled' OR disabled_at IS NOT NULL)
);

CREATE TABLE staff_sessions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id        uuid        NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  token_hash      text,
  mfa_verified_at timestamptz,
  mfa_attempts    smallint    NOT NULL DEFAULT 0,
  ip              inet,
  user_agent      text,
  expires_at      timestamptz NOT NULL,
  last_seen_at    timestamptz,
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_sessions_absolute_ck     CHECK (expires_at <= created_at + interval '8 hours'),
  CONSTRAINT staff_sessions_mfa_attempts_ck CHECK (mfa_attempts BETWEEN 0 AND 5),
  CONSTRAINT staff_sessions_token_ck        CHECK ((mfa_verified_at IS NULL) = (token_hash IS NULL)),
  CONSTRAINT staff_sessions_token_hash_ck   CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE legal_notices (
  id                  uuid              PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                legal_notice_kind NOT NULL,
  version             text              NOT NULL,
  language            text              NOT NULL DEFAULT 'en',
  body_url            text              NOT NULL,
  summary             jsonb             NOT NULL,
  purposes            text[]            NOT NULL DEFAULT '{}',
  material_change     boolean           NOT NULL DEFAULT false,
  is_placeholder      boolean           NOT NULL DEFAULT true,
  effective_at        timestamptz       NOT NULL,
  created_by_staff_id uuid              REFERENCES staff(id) ON DELETE RESTRICT,
  created_at          timestamptz       NOT NULL DEFAULT now(),
  CONSTRAINT legal_notices_version_uq UNIQUE (kind, version, language),
  CONSTRAINT legal_notices_language_ck CHECK (language IN ('en', 'hi'))
);

CREATE TABLE audit_log (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_type  actor_type  NOT NULL,
  actor_id    uuid,
  action      text        NOT NULL,
  entity_type text        NOT NULL,
  entity_id   uuid,
  before      jsonb,
  after       jsonb,
  reason      text,
  request_id  text,
  ip          inet,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_actor_ck  CHECK (actor_type = 'system' OR actor_id IS NOT NULL),
  CONSTRAINT audit_reason_ck CHECK (actor_type <> 'staff' OR (reason IS NOT NULL AND char_length(reason) > 0))
);

CREATE TABLE settings (
  key                 text        PRIMARY KEY,
  value               jsonb       NOT NULL,
  description         text,
  updated_by_staff_id uuid        REFERENCES staff(id) ON DELETE RESTRICT,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_key_ck CHECK (key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$')
);

CREATE TABLE analytics_events (
  id             bigint                  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id       uuid                    NOT NULL,
  name           text                    NOT NULL,
  schema_version smallint                NOT NULL,
  source         analytics_source        NOT NULL,
  actor_type     analytics_actor         NOT NULL,
  user_id        uuid,
  anonymous_id   uuid,
  staff_id       uuid,
  role           user_role,
  entity_id      uuid,
  props          jsonb                   NOT NULL DEFAULT '{}'::jsonb,
  occurred_at    timestamptz             NOT NULL,
  created_at     timestamptz             NOT NULL DEFAULT now(),
  forward_state  analytics_forward_state NOT NULL DEFAULT 'pending',
  forwarded_at   timestamptz,
  CONSTRAINT analytics_event_id_uq UNIQUE (event_id),
  CONSTRAINT analytics_name_ck     CHECK (name ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT analytics_version_ck  CHECK (schema_version >= 1),
  CONSTRAINT analytics_staff_ck    CHECK (NOT (actor_type = 'staff' AND forward_state IN ('pending', 'sent'))),
  CONSTRAINT analytics_staff_id_ck CHECK ((actor_type = 'staff') = (staff_id IS NOT NULL))
);

CREATE TABLE idempotency_keys (
  user_id         uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope           text        NOT NULL,
  key             uuid        NOT NULL,
  request_hash    text        NOT NULL,
  response_status smallint,
  resource_type   text,
  resource_id     uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (user_id, scope, key),
  CONSTRAINT idem_hash_ck CHECK (request_hash ~ '^[0-9a-f]{64}$')
);

-- 4. Indexes (beyond primary keys and unique constraints)
CREATE UNIQUE INDEX users_phone_uq          ON users (phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX users_email_token_uq    ON users (email_verification_token_hash) WHERE email_verification_token_hash IS NOT NULL;
CREATE INDEX users_status_idx               ON users (status) WHERE status <> 'active';
CREATE INDEX staff_role_active_idx          ON staff (role) WHERE status = 'active';
CREATE UNIQUE INDEX staff_sessions_token_uq ON staff_sessions (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX staff_sessions_staff_idx       ON staff_sessions (staff_id) WHERE revoked_at IS NULL;
CREATE INDEX staff_sessions_expires_idx     ON staff_sessions (expires_at);
CREATE INDEX legal_notices_current_idx      ON legal_notices (kind, language, effective_at DESC);
CREATE INDEX audit_entity_idx               ON audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX audit_actor_idx                ON audit_log (actor_type, actor_id, created_at DESC);
CREATE INDEX audit_created_idx              ON audit_log (created_at);
CREATE INDEX analytics_name_time_idx        ON analytics_events (name, created_at);
CREATE INDEX analytics_entity_idx           ON analytics_events (name, entity_id, occurred_at) WHERE entity_id IS NOT NULL;
CREATE INDEX analytics_user_time_idx        ON analytics_events (user_id, created_at) WHERE user_id IS NOT NULL;
CREATE INDEX analytics_anon_idx             ON analytics_events (anonymous_id) WHERE user_id IS NULL AND anonymous_id IS NOT NULL;
CREATE INDEX analytics_forward_idx          ON analytics_events (created_at) WHERE forward_state = 'pending';
CREATE INDEX idem_expires_idx               ON idempotency_keys (expires_at);

-- 5. updated_at trigger (created per table here; later migrations attach it to their own tables)
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER users_set_updated_at    BEFORE UPDATE ON users    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER staff_set_updated_at    BEFORE UPDATE ON staff    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER settings_set_updated_at BEFORE UPDATE ON settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- audit_log is append-only for every role, including the owner (27 §27.10): UPDATE and DELETE raise.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;

CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- 6. Grants (07 §6 section 7, limited to M1 tables)
GRANT USAGE ON SCHEMA public TO tatva_app, tatva_admin, tatva_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, user_roles, staff, staff_sessions, settings, audit_log,
  idempotency_keys, legal_notices, analytics_events TO tatva_app, tatva_admin, tatva_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tatva_app, tatva_admin, tatva_worker;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM tatva_app, tatva_admin, tatva_worker;
REVOKE UPDATE, DELETE ON analytics_events FROM tatva_app, tatva_admin;
REVOKE ALL ON staff, staff_sessions FROM tatva_app;
REVOKE INSERT, UPDATE, DELETE ON settings, legal_notices FROM tatva_app;
REVOKE SELECT ON audit_log FROM tatva_app;
