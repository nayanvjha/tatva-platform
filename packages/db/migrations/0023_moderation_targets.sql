-- 0023 moderation targets: phase P14 (Part 7, phase 7.4; D-P14-46).
-- `report_target` gained `board` (0018) and `ai_output` (0020), but `moderation_target` did not, so a staff
-- decision on a board or AI output report could not be recorded in `moderation_actions`. Enum values only;
-- nothing else changes. Forward-only, like every migration here.

ALTER TYPE moderation_target ADD VALUE IF NOT EXISTS 'board';
ALTER TYPE moderation_target ADD VALUE IF NOT EXISTS 'ai_output';
