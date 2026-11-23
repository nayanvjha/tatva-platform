-- Seed 056 (SI-002, D-SI-04). `features.spatial_index` is off in every environment until the
-- founder turns it on (the registry makes a built feature ON in local and staging; this stored
-- switch decides production and test, seeded off). `spatial.weights` holds the configurable pillar
-- weights (Report 4 section 2, sum 100); architect calibration (SI-008) changes this data, not code.
-- The index is read-only and uncalibrated here and is never shown as a professional assessment.
-- Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.spatial_index', '{"enabled":false}',
   'Spatial Intelligence index (SI-002): read-only, uncalibrated 0 to 10 index with pillars, reasons and confidence; off until the founder turns it on'),
  ('spatial.weights',
   '{"weights":{"light_solar":18,"functional_zoning":16,"circulation_access":14,"spatial_proportions":10,"furniture_storage":10,"privacy_acoustic":8,"ventilation_comfort":8,"sattva_harmony":6,"vastu":5,"flexibility":5}}',
   'Spatial Intelligence index pillar weights (SI-002, Report 4; PROPOSED, calibrated in SI-008)')
ON CONFLICT (key) DO NOTHING;
