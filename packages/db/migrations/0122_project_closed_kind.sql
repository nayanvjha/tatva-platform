-- 0122 controlled job closure, enum value (Scenario 2 W4.03, PR-3 of 33-PROJECT-RECORD/04). The value
-- sits alone in its file: a value added with ALTER TYPE ... ADD VALUE cannot be used in the transaction
-- that adds it, and the migrator runs each file in one transaction (0115, 0117 and 0120 precedent).
--
-- * `project_event_kind`: `project_closed`, the homeowner accepted handover and the job closed. The
--   payload names the approvals row (`approval_id`).
--
-- Rollback: enum values cannot be removed by ALTER TYPE; it stays unused.

ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'project_closed';
