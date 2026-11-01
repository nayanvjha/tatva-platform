-- Settings added in A4 (board editor and present, Part 11). Idempotent; runs in every environment. No
-- personal data, no secrets.
-- `limits.boards` gains the canvas numbers, PROPOSED until the founder sets `{n}` (D-A4-06, A4-Q1):
-- placements per canvas, the large-board Banner point and undo steps. Keys already present are kept.
UPDATE settings
   SET value = '{"placements_per_canvas":60,"canvas_large_at":30,"undo_steps":50}'::jsonb || value
 WHERE key = 'limits.boards'
   AND NOT (value ? 'placements_per_canvas' AND value ? 'canvas_large_at' AND value ? 'undo_steps');

-- `features.board_export` (D-A4-14): the B-07 PDF export. Off by default; staging switches it on through
-- STAGING_FEATURES. It stays off in production until counsel writes the PDF footer and image-rights line.
-- `url_ttl_seconds` is the life of the signed download URL and `sweep_after_minutes` the age after which
-- J-25's sweep deletes any export file (D-A4-13, PROPOSED). Not part of GET /app/flags.
INSERT INTO settings (key, value, description) VALUES
  ('features.board_export', '{"enabled":false,"url_ttl_seconds":600,"sweep_after_minutes":30}',
   'A4 (D-A4-14): board PDF export; signed URL life and the sweep age (D-A4-13)')
ON CONFLICT (key) DO NOTHING;
