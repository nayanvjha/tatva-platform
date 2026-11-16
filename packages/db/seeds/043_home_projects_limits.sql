-- Seed 043 (BF-081 running DS-009). Home project limits, PROPOSED values: 20 projects per member
-- (archived ones count) and 10 plans per project. Plans keep `limits.plans` (seed 031) as well.
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('limits.home_projects', '{"projects_per_user":20,"plans_per_project":10}',
   'Plan Studio home projects (PROPOSED, DS-009): projects per member, archived included, and plans per project')
ON CONFLICT (key) DO NOTHING;
