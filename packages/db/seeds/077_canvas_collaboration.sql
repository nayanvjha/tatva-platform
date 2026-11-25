-- Seed 077 (G-15, Track G canvas export, comments and sharing). The three switches are stored off;
-- their registry entries have no testingDefault, so local and staging read them on and production
-- keeps them off. Idempotent; no personal data, no secrets.
-- * `features.canvas_export`: the switch plus the signed link life (600 s) and the sweep age (30 min),
--   both copied from `features.board_export` (seed 017, D-A4-13) so the two exports behave alike.
-- * `canvas.collab`: `export_max_pixels` 40,000,000 per rendered page (an estimate set at build: about
--   a 2x render of a 4000 by 5000 frame, within sharp's default input limit of 268 million pixels);
--   `comment_max_length` 2,000 characters (DATA_MODEL section 5 and the plan comments CHECK, 0054);
--   `share_default_expiry_days` 30 (an estimate set at build, PROPOSED for the founder).
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_export', '{"enabled":false,"url_ttl_seconds":600,"sweep_after_minutes":30}',
   'Creative Canvas export (G-15): PNG, JPG, PDF of a selection, frames or the board; link life and sweep age'),
  ('features.canvas_comments', '{"enabled":false}',
   'Creative Canvas comments (G-15): pinned threads, replies, mentions, resolve'),
  ('features.canvas_sharing', '{"enabled":false}',
   'Creative Canvas sharing (G-15): view-only and comment-only links, named versions'),
  ('canvas.collab', '{"export_max_pixels":40000000,"comment_max_length":2000,"share_default_expiry_days":30}',
   'Creative Canvas (G-15): export page pixel cap, comment length, share link life; targets set at build')
ON CONFLICT (key) DO NOTHING;
