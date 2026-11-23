-- 0066 AI Room Design Engine enums (ARD prompt 03A, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE, D-ARD-24).
--
-- Enum values only. The migrator runs each file in one transaction, and a value added with
-- ALTER TYPE ... ADD VALUE cannot be used in the same transaction (see the header of 0058). The engine
-- schema that names these values (file purposes in the reference predicate, capabilities in seeds)
-- is the next file, 0067 (canonical names amendment 22).
--
-- * ai_capability gains the six engine steps: reference_analysis (P08), design_spec (P06), room_edit
--   (P09), room_segment (P09), design_turn (P10), room_check (P12). Every one stays switched off in
--   `ai.capabilities` (seed 053) until the prompt that builds it.
-- * file_purpose gains ai_master (untagged private master of an AI image, never served, D-ARD-07),
--   ai_mask (region masks, P09) and ai_reference (member reference pictures, P08). All three are
--   server-only in contracts until those prompts open uploads (review decision R-12).
--
-- Risk on staging: none; the values are unused until code uses them.
-- Rollback: enum values cannot be dropped in PostgreSQL. Unused values are harmless; leave them.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'reference_analysis';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'design_spec';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'room_edit';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'room_segment';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'design_turn';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'room_check';

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'ai_master';
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'ai_mask';
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'ai_reference';
