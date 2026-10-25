-- 0014 visual foundation checks: phase MB-2 (D-MB2-01). A separate file so 0013's new 'ai_output' enum value is
-- committed before a constraint may use it (each migration file runs in its own transaction, migrator.ts).
-- An AI output is always private and always carries source_kind 'ai_output' (21/04 section 3, AI rule 7).
ALTER TABLE files
  ADD CONSTRAINT files_ai_output_ck CHECK (purpose <> 'ai_output' OR (source_kind = 'ai_output' AND visibility = 'private'));
-- Room photos sent to AI and own photos on boards are never public either (21/10 section 2; the public image
-- route also re-checks visibility on every request).
ALTER TABLE files
  ADD CONSTRAINT files_private_new_ck CHECK (purpose NOT IN ('ai_input', 'board_photo') OR visibility = 'private');
