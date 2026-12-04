-- 0118 a job can be reported (Scenario 2 W4.01, 33/04 PR-3 row). `report_target` and
-- `moderation_target` gain `project` in their own file (0054 precedent), so either person on a job
-- can send it to the safety queue. Staff never edit or resolve snags (D-PR-18); the moderation value
-- is there so a staff action can name the job.
--
-- Rollback: enum values cannot be removed by ALTER TYPE; they stay unused.

ALTER TYPE report_target     ADD VALUE IF NOT EXISTS 'project';
ALTER TYPE moderation_target ADD VALUE IF NOT EXISTS 'project';
