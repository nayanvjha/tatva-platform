-- Seed 049 (BF-141 running DS-055). Site visits and execution approval stay switched off until
-- counsel reads the wording. Who may record a visit follows SD-10 option A (the plan's reviewing
-- professional, still eligible under SD-09 C at submit). Limits are PROPOSED estimates (D-DS row;
-- no published tolerance has been read): tolerance 20 mm, at least 1 and at most 4 photos a wall,
-- visits expire after 30 days. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_site_visit', '{"enabled":false}',
   'Plan Studio site visits (DS-055); off until counsel reads the wording'),
  ('features.plan_execution_approval', '{"enabled":false}',
   'Plan Studio execution approval (DS-055, SD-11 option B); off until counsel reads the wording'),
  ('plan_site_visit.eligibility', '{"policy":"reviewer","reviewer_policy":"verified_with_checked_registration"}',
   'Who may record a site visit (SD-10 option A): the reviewing professional'),
  ('limits.plan_site_visit', '{"tolerance_mm":20,"photos_min_per_wall":1,"photos_max_per_wall":4,"visit_expiry_days":30}',
   'Site visit limits (PROPOSED estimates, DS-055): tolerance, photos per wall, expiry days')
ON CONFLICT (key) DO NOTHING;
