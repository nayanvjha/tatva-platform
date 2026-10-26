-- 0012 devices: migration batch M9 (P11, P11-PLAN §4; MVP-D-115; DS §7 line 404).
-- One row per app installation of a member, on Android and iPhone alike, registered on every launch with
-- its app version, with or without a push token (D-P11-22), so every installed version stays known and
-- reachable (D-P11-20, the founder's Rapidry lesson). The Expo push service carries FCM and APNs.
-- Changes from 07 (which still describes Web Push `push_subscriptions`, replaced by MVP-D-115):
-- * `devices` instead of `push_subscriptions`; deliveries point at a device (D-P3-32).
-- * `provider_ticket` on deliveries for Expo receipts (P11.2-5).
-- * `push_title` and `push_body` on deliveries: the push copy is fixed when the notice is written
--   (`@tatva/core` push.ts: "a push says who, never what"), so the worker never rebuilds it.
-- A device row goes when its session is revoked (the API deletes it) or its user is erased (J-10).

CREATE TYPE push_permission AS ENUM ('granted', 'denied', 'undetermined', 'provisional');

CREATE TABLE devices (
  id              uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id      uuid            REFERENCES sessions(id) ON DELETE SET NULL,
  installation_id text            NOT NULL,
  platform        client_platform NOT NULL,
  push_token      text,
  os_permission   push_permission NOT NULL DEFAULT 'undetermined',
  app_version     text            NOT NULL,
  build_number    text,
  os_version      text,
  locale          text,
  created_at      timestamptz     NOT NULL DEFAULT now(),
  last_seen_at    timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT devices_platform_ck     CHECK (platform IN ('android', 'ios')),
  CONSTRAINT devices_installation_ck CHECK (installation_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  CONSTRAINT devices_token_ck        CHECK (push_token IS NULL
                                            OR push_token ~ '^(Exponent|Expo)PushToken\[[^]]{1,200}\]$'),
  CONSTRAINT devices_version_ck      CHECK (app_version ~ '^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$'),
  CONSTRAINT devices_build_ck        CHECK (build_number IS NULL OR char_length(build_number) <= 32),
  CONSTRAINT devices_os_ck           CHECK (os_version IS NULL OR char_length(os_version) <= 32),
  CONSTRAINT devices_locale_ck       CHECK (locale IS NULL OR char_length(locale) <= 35),
  CONSTRAINT devices_installation_uq UNIQUE (user_id, installation_id)
);

-- A token belongs to one installation at a time (D-P11-28).
CREATE UNIQUE INDEX devices_token_uq    ON devices (push_token) WHERE push_token IS NOT NULL;
-- The update notice finds devices below a version on a platform (D-P11-20).
CREATE INDEX devices_version_idx        ON devices (platform, app_version);
CREATE INDEX devices_session_idx        ON devices (session_id) WHERE session_id IS NOT NULL;

ALTER TABLE notification_deliveries
  ADD COLUMN device_id       uuid REFERENCES devices(id) ON DELETE CASCADE,
  ADD COLUMN provider_ticket text,
  ADD COLUMN push_title      text,
  ADD COLUMN push_body       text,
  ADD CONSTRAINT deliveries_device_ck CHECK ((channel = 'push') = (device_id IS NOT NULL)),
  ADD CONSTRAINT deliveries_copy_ck   CHECK ((channel = 'push') = (push_title IS NOT NULL AND push_body IS NOT NULL)),
  ADD CONSTRAINT deliveries_copy_len_ck CHECK (char_length(push_title) <= 50 AND char_length(push_body) <= 120),
  ADD CONSTRAINT deliveries_ticket_ck CHECK (provider_ticket IS NULL OR char_length(provider_ticket) <= 200);
CREATE UNIQUE INDEX deliveries_device_uq ON notification_deliveries (notification_id, device_id)
  WHERE device_id IS NOT NULL;
-- Receipts read sent push rows that still hold a ticket (P11.2-5).
CREATE INDEX deliveries_ticket_idx ON notification_deliveries (sent_at)
  WHERE provider_ticket IS NOT NULL;

-- The API registers and removes a member's own devices; the worker clears dead tokens and erases rows
-- (J-10); staff read only.
GRANT SELECT, INSERT, UPDATE, DELETE ON devices TO tatva_app;
GRANT SELECT, UPDATE, DELETE ON devices TO tatva_worker;
GRANT SELECT ON devices TO tatva_admin;
