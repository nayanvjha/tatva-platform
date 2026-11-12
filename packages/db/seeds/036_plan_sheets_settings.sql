-- Seed 036 (DS-063, D-DS-253). `features.plan_sheets`: drawing sheets as a server PDF (J-39). Off in
-- every environment until the founder turns it on. The link life (300 s) and sweep age (30 minutes)
-- are PROPOSED, copying the board export pattern (seed 017). Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_sheets', '{"enabled":false,"url_ttl_seconds":300,"sweep_after_minutes":30}',
   'Plan Studio drawing sheets made on the server (DS-063, PROPOSED values; off until the founder turns it on)')
ON CONFLICT (key) DO NOTHING;
