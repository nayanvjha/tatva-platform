-- Seed 119 (AHS-P02.4, geometry previews, 11 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * geometry.eval: `geom-eval` jobs running at once across the workers (2, an estimate from the AHS
--   research doc 28), inside the `ai` queue's total of 4 per worker. A key of its own: the strict
--   `ai.concurrency` record takes Tatva AI capabilities only, and a `geom_eval` key there would stop
--   every older reader of that setting from parsing it. Nothing runs while `features.part_model`
--   is off.
INSERT INTO settings (key, value, description) VALUES
  ('geometry.eval', '{"concurrency":2}',
   'AHS-P02.4: geometry preview jobs (geom-eval) running at once across the workers')
ON CONFLICT (key) DO NOTHING;
