-- Seed 057 (SI-008). `features.spatial_ai` is off in every environment until the founder turns it
-- on and an AI provider key is set. `spatial.calibration` records the architect-calibration state;
-- it starts uncalibrated and not founder-approved, so the index is shown as an estimate, never a
-- professional assessment, until both are true (calibrationAllowsAssessment). Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.spatial_ai', '{"enabled":false}',
   'Spatial AI explanations and calibration (SI-008): the model only phrases the engine''s findings; off until the founder turns it on and an AI key is set'),
  ('spatial.calibration',
   '{"calibrated":false,"founderApproved":false,"architectCount":0,"agreement":null,"note":null}',
   'Spatial Intelligence calibration (SI-008): architect agreement and founder sign-off; until both, the index is an estimate, never a professional assessment')
ON CONFLICT (key) DO NOTHING;
