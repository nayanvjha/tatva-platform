-- Seed 105 (AI3-08 dimensioned design specification, 2 Dec 2026). Idempotent; new rows only.
-- * features.design_spec: stored off. The "Spec" tab, `GET /workspace/projects/:id/spec` and the
--   spec PDF answer 404 until the founder switches it on. No Tatva AI call and no prompt row.
INSERT INTO settings (key, value, description) VALUES
  ('features.design_spec', '{"enabled":false}',
   'AI3-08: the dimensioned design specification (Spec tab and PDF); off until the founder switches it on')
ON CONFLICT (key) DO NOTHING;
