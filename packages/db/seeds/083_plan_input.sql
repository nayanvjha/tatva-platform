-- Seed 083 (G-21, Track G plan input; 12_FLOORPLAN_3D sections 1 to 4). Idempotent; runs in every
-- environment. New keys only (ON CONFLICT DO NOTHING), so anything staff set by hand wins. Every number
-- is an ESTIMATE set at build, not a measured or calibrated figure.
--
-- * features.plan_input: stored off. Plan Studio reads its own switch from the web server's
--   PLAN_INPUT variable (web-features, registry default: on in local and staging, off in production);
--   this row is the console's record of the same switch.
-- * plans.input: band cut-offs high 0.8 and low 0.5 (the "Read clearly", "Check this" and "Not sure"
--   bands; to be calibrated on the spatial calibration page, not assumed correct); PDF pages offered
--   50; DXF read at most 10 MiB and 50,000 entities (parser-bomb caps; a house plan DXF is far smaller).
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_input', '{"enabled":false}', 'Plan input (G-21): DXF and PDF line reading, sketch mode, confidence bands; the web reads PLAN_INPUT'),
  ('plans.input', '{"band_high":0.8,"band_low":0.5,"max_pdf_pages":50,"max_dxf_bytes":10485760,"max_dxf_entities":50000}',
   'Plan input (G-21): confidence band cut-offs and reading caps; estimates set at build, to be calibrated')
ON CONFLICT (key) DO NOTHING;
