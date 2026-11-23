-- Seed 055 (SI-004/005/006). The read-only findings, recommendations and Snapshot report surfaces.
-- Each is a built feature: the registry makes it ON in local and staging; these stored switches
-- decide production and test, seeded off until the founder turns them on. The surfaces are
-- read-only and uncalibrated, computed by the deterministic @tatva/design engine, and are never
-- shown as a professional assessment. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.spatial_findings', '{"enabled":false}',
   'Findings on the plan (SI-004): read-only ranked findings from the index with colour, icon and reasoning; off until the founder turns it on'),
  ('features.spatial_recommendations', '{"enabled":false}',
   'Recommendations (SI-005): read-only ranked corrections, non-structural first, with estimated gains; off until the founder turns it on'),
  ('features.spatial_report', '{"enabled":false}',
   'Spatial Snapshot report (SI-006): the on-screen one-page summary with the honest limitations note; off until the founder turns it on')
ON CONFLICT (key) DO NOTHING;
