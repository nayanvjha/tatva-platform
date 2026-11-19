-- Seed 045 (BF-140 running DS-059). Plan sharing limits, PROPOSED estimates: 10 people per plan,
-- 5 live view-only links per plan and 20 invitations per owner a day. The shared read is limited
-- per IP (L-PLAN-SHARE, 30 a minute, PROPOSED) to slow token guessing. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('limits.plan_shares', '{"members_per_plan":10,"links_per_plan":5,"invites_per_owner_per_day":20}',
   'Plan Studio sharing (PROPOSED, DS-059): people per plan, live links per plan, invitations per owner a day')
ON CONFLICT (key) DO NOTHING;

-- L-PLAN-SHARE bucket: a key inside `limits.rate`, added only if absent.
UPDATE settings
   SET value = value || '{"plan_share_read_per_ip_min":30}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'plan_share_read_per_ip_min');
