-- 0004 notifications: last part of migration batch M2 (spec v1.1 §7, P3 notification core).
-- notifications, notification_deliveries and notification_preferences as 07-TATVA-MVP-DATABASE v1.1
-- §3.13, with one native change: notification_deliveries has no push_subscription_id. The native plan
-- replaces web push subscriptions with a `devices` table (MVP-D-115, batch M9, P11); that migration adds
-- the device column, its foreign key and the per-device unique index (D-P3-32).

CREATE TYPE notification_channel  AS ENUM ('push', 'sms', 'email', 'in_app');  -- in_app: preferences only (the updates group)
CREATE TYPE notification_group    AS ENUM ('security', 'account', 'messages', 'consultations', 'verification', 'safety', 'updates', 'ops');
CREATE TYPE notification_priority AS ENUM ('critical', 'high', 'normal', 'low');

CREATE TABLE notifications (
  id            uuid                  PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid                  REFERENCES users(id) ON DELETE CASCADE,
  staff_id      uuid                  REFERENCES staff(id) ON DELETE CASCADE,
  actor_user_id uuid                  REFERENCES users(id) ON DELETE SET NULL,
  event_code    text                  NOT NULL,
  event_group   notification_group    NOT NULL,
  priority      notification_priority NOT NULL DEFAULT 'normal',
  title         text                  NOT NULL,
  body          text,
  deep_link     text,
  entity_type   text,
  entity_id     uuid,
  dedupe_key    text,
  read_at       timestamptz,
  created_at    timestamptz           NOT NULL DEFAULT now(),
  CONSTRAINT notifications_event_code_ck CHECK (event_code ~ '^NTF-[0-9]{2}$'),
  CONSTRAINT notifications_deep_link_ck CHECK (deep_link IS NULL OR deep_link ~ '^/'),
  CONSTRAINT notifications_one_recipient_ck CHECK ((user_id IS NULL) <> (staff_id IS NULL)),
  CONSTRAINT notifications_ops_group_ck CHECK ((event_group = 'ops') = (staff_id IS NOT NULL))
);

CREATE TABLE notification_deliveries (
  id               uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id  uuid                 NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel          notification_channel NOT NULL,
  template_version integer,
  status           delivery_status      NOT NULL DEFAULT 'queued',
  attempts         smallint             NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz,
  provider_ref     text,
  reason_code      text,
  sent_at          timestamptz,
  created_at       timestamptz          NOT NULL DEFAULT now(),
  updated_at       timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT deliveries_attempts_ck CHECK (attempts BETWEEN 0 AND 4),  -- 1 first attempt plus 3 retries (11 section 3.4)
  CONSTRAINT deliveries_sent_ck     CHECK (status <> 'sent' OR sent_at IS NOT NULL),
  CONSTRAINT deliveries_channel_ck  CHECK (channel <> 'in_app')
);

CREATE TABLE notification_preferences (
  user_id     uuid                 NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_group notification_group   NOT NULL,
  channel     notification_channel NOT NULL,
  enabled     boolean              NOT NULL,
  updated_at  timestamptz          NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_group, channel),
  CONSTRAINT prefs_locked_ck  CHECK (enabled OR event_group NOT IN ('security', 'account', 'verification', 'safety')),
  CONSTRAINT prefs_in_app_ck  CHECK (channel <> 'in_app' OR event_group = 'updates'),
  CONSTRAINT prefs_no_ops_ck  CHECK (event_group <> 'ops')
);

CREATE UNIQUE INDEX notifications_dedupe_uq       ON notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND user_id IS NOT NULL;
CREATE UNIQUE INDEX notifications_staff_dedupe_uq ON notifications (staff_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND staff_id IS NOT NULL;
CREATE INDEX notifications_user_idx               ON notifications (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX notifications_staff_idx              ON notifications (staff_id, created_at DESC) WHERE staff_id IS NOT NULL;
CREATE INDEX notifications_unread_idx             ON notifications (user_id) WHERE read_at IS NULL AND user_id IS NOT NULL;
CREATE INDEX notifications_actor_idx              ON notifications (actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX notifications_created_idx            ON notifications (created_at);
CREATE UNIQUE INDEX deliveries_channel_uq         ON notification_deliveries (notification_id, channel) WHERE channel <> 'push';
CREATE INDEX deliveries_notification_idx          ON notification_deliveries (notification_id);
CREATE INDEX deliveries_retry_idx                 ON notification_deliveries (next_attempt_at) WHERE status = 'queued';

CREATE TRIGGER deliveries_set_updated_at BEFORE UPDATE ON notification_deliveries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER prefs_set_updated_at      BEFORE UPDATE ON notification_preferences FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON notifications, notification_deliveries, notification_preferences TO tatva_app, tatva_admin, tatva_worker;
