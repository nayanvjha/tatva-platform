-- Settings added in MB-3 (boards). Idempotent; runs in every environment. No personal data, no secrets.
-- `limits.boards`: PROPOSED numbers until OD-12 sets `{n}`; `note_length` is at most the DDL cap of 500;
-- `palette_colours` is the B-02 strip size; `palette_merge_distance` merges near colours (CIELAB delta E).
-- `features.boards` itself was seeded off by MB-2 (008).
INSERT INTO settings (key, value, description) VALUES
  ('limits.boards',
   '{"boards_per_user":50,"items_per_board":300,"notes_per_board":100,"note_length":500,"palette_colours":8,"palette_merge_distance":12}',
   'MB-3 (AM-033, OD-12 PROPOSED): boards, items, notes, note length, palette size and merge distance')
ON CONFLICT (key) DO NOTHING;

-- Board writes bucket (D-MB3-07): a key inside `limits.rate`, added only if absent.
UPDATE settings
   SET value = value || '{"boards_write_per_min":60}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'boards_write_per_min');
