-- 0072 design views (G-07, Track G collections web; stop-and-explain note in
-- docs/collections/G-07-RECORD.md section 1).
--
-- One row per design, viewer and day, so Trending (07 section 4) counts real detail-page views,
-- de-duplicated per person per day. `viewer_key` is `u:{user id}` for a signed-in member or
-- `a:{sha256 hex of a random session id}` for a visitor: never an IP address or a fingerprint.
-- `user_id` is set only for members so account deletion can find the rows.
--
-- Account deletion (worker J-10): `user_id` references `users` ON DELETE CASCADE, and J-10 also
-- deletes the member's rows by `user_id` (worker deletion-diff test). Retention: the trending job
-- (J-54) deletes rows older than 30 days.
--
-- Rollback strategy (forward-only migrator): a later migration runs `DROP TABLE design_views;`.

CREATE TABLE design_views (
  design_id  uuid        NOT NULL REFERENCES studio_designs(id) ON DELETE CASCADE,
  viewer_key text        NOT NULL,
  day        date        NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  user_id    uuid        REFERENCES users(id) ON DELETE CASCADE,
  viewed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (design_id, viewer_key, day),
  CONSTRAINT design_views_key_ck  CHECK (viewer_key ~ '^(u:[0-9a-f-]{36}|a:[0-9a-f]{64})$'),
  CONSTRAINT design_views_user_ck CHECK ((user_id IS NULL) = (viewer_key LIKE 'a:%'))
);
CREATE INDEX design_views_day_idx  ON design_views (day, design_id);
CREATE INDEX design_views_user_idx ON design_views (user_id) WHERE user_id IS NOT NULL;

GRANT SELECT, INSERT ON design_views TO tatva_app;
GRANT SELECT, DELETE ON design_views TO tatva_worker, tatva_admin;
