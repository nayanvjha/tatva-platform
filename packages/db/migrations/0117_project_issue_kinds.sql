-- 0117 snag list, history kinds (Scenario 2 W4.01, PR-3 of 33-PROJECT-RECORD/04). Enum values sit
-- alone in their file: a value added with ALTER TYPE ... ADD VALUE cannot be used in the transaction
-- that adds it (0115 precedent).
--
-- * `issue_raised`, `issue_updated` (an edit, or the owner starting work), `issue_fixed`,
--   `issue_accepted`, `issue_reopened`, and `milestone_issue_raised` (an issue held a submitted
--   milestone back from confirmation).
--
-- Rollback: enum values cannot be removed by ALTER TYPE; they stay unused.

ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'issue_raised';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'issue_updated';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'issue_fixed';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'issue_accepted';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'issue_reopened';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'milestone_issue_raised';
