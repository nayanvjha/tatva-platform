-- Seed 048 (BF-141 running DS-054). Professional review stays switched off until counsel reads the
-- wording. Eligibility follows SD-09 option C (decided by delegation, 16 Nov 2026): verified
-- architects whose COA registration Tatva staff checked. Limits are PROPOSED estimates (D-DS row):
-- 3 open requests per plan, 5 requests per owner a day, 200 comments per review, requests expire
-- after 14 days and a submitted review stops counting after 365 days. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_review', '{"enabled":false}',
   'Plan Studio professional review (DS-054); off until counsel reads the wording'),
  ('plan_review.eligibility', '{"policy":"verified_with_checked_registration"}',
   'Who may review a plan (SD-09 option C): verified, not suspended, COA registration checked'),
  ('limits.plan_review', '{"open_requests_per_plan":3,"requests_per_owner_per_day":5,"comments_per_review":200,"request_expiry_days":14,"review_expiry_days":365}',
   'Plan review limits (PROPOSED, DS-054): open requests, requests a day, comments, expiry days')
ON CONFLICT (key) DO NOTHING;
