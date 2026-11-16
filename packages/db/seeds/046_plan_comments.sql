-- Seed 046 (BF-140 running DS-060). Plan comment limits, PROPOSED estimates: 200 threads per plan,
-- 100 comments per thread and 60 comments per person an hour. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('limits.plan_comments', '{"threads_per_plan":200,"comments_per_thread":100,"comments_per_user_per_hour":60}',
   'Plan Studio comments (PROPOSED, DS-060): threads per plan, comments per thread, comments per person an hour')
ON CONFLICT (key) DO NOTHING;
