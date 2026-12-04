-- 0120 structured handover, enum values (Scenario 2 W4.02, PR-3 of 33-PROJECT-RECORD/04). Enum values
-- sit alone in their file: a value added with ALTER TYPE ... ADD VALUE cannot be used in the
-- transaction that adds it (0115 and 0117 precedent).
--
-- * `project_event_kind`: `handover_requested` (the professional asked for handover), `handover_line_checked`
--   (one estimate line marked as agreed, changed or not done), `handover_withdrawn` (the professional took
--   the request back) and `handover_returned` (the homeowner added a snag, so the job went back to active).
-- * `file_purpose`: `project_export`, the handover pack PDF the worker makes; private to the job's two
--   people, not moderated, never sent to Tatva AI.
--
-- Rollback: enum values cannot be removed by ALTER TYPE; they stay unused.

ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'handover_requested';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'handover_line_checked';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'handover_withdrawn';
ALTER TYPE project_event_kind ADD VALUE IF NOT EXISTS 'handover_returned';
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'project_export';
