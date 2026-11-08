-- Seed 033 (DS-019, D-DS-163). `features.plan_generator_v2` makes generator v2 (the rule-based
-- layout search, no AI) the default for `POST /plans/generate` when a request does not name an
-- engine. Off in every environment: turning it on for members is a founder decision after the
-- benchmark (TATVA-DOCS/32 IMPLEMENTATION-PROMPTS DS-019). Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_generator_v2', '{"enabled":false}',
   'Plan Studio generator v2 as the default engine (DS-019; off until the founder turns it on after the benchmark)')
ON CONFLICT (key) DO NOTHING;
