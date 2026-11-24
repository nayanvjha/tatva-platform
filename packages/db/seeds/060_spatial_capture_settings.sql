-- Seed 060 (SI-003). The confirm-geometry gate for an uploaded plan. A built feature: the registry
-- makes it ON in local and staging; this stored switch decides production and test, seeded off until
-- the founder turns it on. An uploaded plan (read by the wall finder) is never scored until the user
-- confirms scale, boundaries, room types and the entrance (a guessed score would be dishonest).
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.spatial_capture', '{"enabled":false}',
   'Plan upload and confirm (SI-003): an uploaded plan is confirmed (scale, boundaries, room types, entrance) before scoring; off until the founder turns it on')
ON CONFLICT (key) DO NOTHING;
