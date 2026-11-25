-- Seed 075 (G-13, Track G Creative Canvas). `features.canvas_web` is stored off; its registry entry has no
-- testingDefault, so local and staging read it on and production keeps it off. `canvas.limits` (targets
-- set at build, not measured): 2000 elements per document (09 section 11's large-document target), 200
-- ops per batch, 16384 bytes of props per element (the 0077 cap). Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_web', '{"enabled":false}',
   'Creative Canvas on the web (G-13): documents, elements, op batches and A4 board documents; off in production'),
  ('canvas.limits', '{"elements_per_document":2000,"ops_per_batch":200,"props_bytes":16384}',
   'Creative Canvas (G-13): elements per document, ops per batch, props bytes per element; targets')
ON CONFLICT (key) DO NOTHING;
