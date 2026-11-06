-- Seed 031 (Plan Studio PS-1, D-PS-15). `features.plan_studio` is off in every environment until the
-- founder turns it on; `limits.plans` values are PROPOSED. Plan writes share the design write rate
-- (`limits.rate.design_write_per_min`, seed 019). Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_studio', '{"enabled":false}',
   'Plan Studio: whole-home floor plans, stored versions, server checks (32-AI-DESIGN-STUDIO; off until the founder turns it on)'),
  ('limits.plans', '{"plans_per_user":20,"versions_per_plan":500}',
   'Plan Studio (PROPOSED, D-PS-15): home plans per member and saved versions per plan')
ON CONFLICT (key) DO NOTHING;
