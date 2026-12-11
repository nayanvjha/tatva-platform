-- Seed 129 (AHS-P02.9, geometry job lifecycle, 12 Dec 2026). Idempotent; runs in every environment.
-- No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * geometry.executor_enabled: false. While false (or absent) geometry previews are built by the
--   pure TypeScript `ts-box` executor and labelled "Simplified 3D"; the Manifold child process
--   (D-AHS-02) runs only once staff set it true. A plain boolean, as `ai.kill_switch`.
-- Not seeded on purpose: `ai.timeouts_ms.geom_eval` (the code uses 10,000 ms, an estimate, while it
-- is absent; writing it into the shared `ai.timeouts_ms` row would change a live setting) and any
-- `ai.paused_capabilities` value (`geom_eval` is accepted there now; nothing is paused).
INSERT INTO settings (key, value, description) VALUES
  ('geometry.executor_enabled', 'false',
   'AHS-P02.9: true builds geometry previews with Manifold; false builds them with ts-box (Simplified 3D)')
ON CONFLICT (key) DO NOTHING;
