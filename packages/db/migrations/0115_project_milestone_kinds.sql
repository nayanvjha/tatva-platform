-- 0115 agreed milestones, enum values (Scenario 2 W4.04, PR-2 of 33-PROJECT-RECORD/04). The migrator
-- runs each file in one transaction, and a value added with ALTER TYPE ... ADD VALUE cannot be used in
-- that transaction, so the values sit alone here and 0116 (the tables) never names them as enum values
-- either (33/03 PR-2 note).
--
-- * `file_purpose` gains `project_evidence`: a site photo of a job, private to the job's two people,
--   never moderated, never sent to Tatva AI.
-- * `project_event_kind` gains the PR-2 history kinds.
--
-- Rollback: enum values cannot be removed by ALTER TYPE; they stay unused.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'project_evidence';

ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'milestone_started';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'milestone_submitted';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'milestone_confirmed';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'milestone_date_moved';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'evidence_added';
