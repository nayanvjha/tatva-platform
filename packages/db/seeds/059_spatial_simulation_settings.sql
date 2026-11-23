-- Seed 059 (SI-007). The sun-path, circulation heatmap and cross-ventilation overlays on the plan.
-- A built feature: the registry makes it ON in local and staging; this stored switch decides
-- production and test, seeded off until the founder turns it on. The overlays are estimated, drawn
-- by the Plan Studio canvas from the deterministic @tatva/design engine. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.spatial_simulation', '{"enabled":false}',
   'Sun-path and heatmaps (SI-007): the sun-path shading, circulation heatmap and cross-ventilation overlays on the plan; off until the founder turns it on')
ON CONFLICT (key) DO NOTHING;
