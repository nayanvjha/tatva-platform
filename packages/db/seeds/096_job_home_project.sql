-- Seed 096 (Scenario 2 W0.03, one home project). Idempotent; new key only.
-- * projects.job_home_project: stored off. While off, a new job may be created without a home
--   project (old clients keep working). Staff switch it on once the job backfill (worker
--   project-job-backfill) reports zero unexplained jobs; from then on POST /conversations/:id/projects
--   needs `home_project_id`.
-- * ops.project_job_backfill.mode dry_run: the daily job backfill writes nothing and logs its report
--   until staff set it to live (then off once every job is linked or listed).
INSERT INTO settings (key, value, description) VALUES
  ('projects.job_home_project', '{"enabled":false}', 'Projects (W0.03): new jobs must name the homeowner''s home project'),
  ('ops.project_job_backfill', '{"mode":"dry_run"}', 'Ops (W0.03): job backfill onto home projects: off, dry_run or live')
ON CONFLICT (key) DO NOTHING;
