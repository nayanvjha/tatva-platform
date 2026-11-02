-- Seed 019 (written as 017 on branch ai-design-slice; renumbered under D-TB-02).
-- Settings for the AI design platform slice (TATVA-DOCS/26-AI-DESIGN-PLATFORM). Idempotent; runs in
-- every environment. `features.design_studio` is off by default (founder decision D-1 in 24/08 puts
-- dimension-aware design after the MVP). `limits.design` values are PROPOSED (D-AID-12).
INSERT INTO settings (key, value, description) VALUES
  ('features.design_studio', '{"enabled":false}',
   'AI design slice: room projects, scene editor, validator (26-AI-DESIGN-PLATFORM; off until the founder turns it on)'),
  ('limits.design', '{"projects_per_user":20,"versions_per_project":500}',
   'AI design slice (PROPOSED, D-AID-12): room projects per member and saved versions per project')
ON CONFLICT (key) DO NOTHING;

UPDATE settings
   SET value = value || '{"design_write_per_min":60}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'design_write_per_min');
