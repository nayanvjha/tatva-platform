-- 0100 API writes workflow context events (AI3-05, TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md).
-- The workflow router records which workflow and step each run went through, and whether rules and
-- knowledge were added (counts only, never the text), as one `ai_run_events` row with step
-- `workflow_context`. Two of the wired capabilities (design_turn, design_spec prompt assist) run inline
-- in the API, whose groups could only read events (0067). This adds INSERT for `tatva_app`; no read,
-- update or delete changes, no other table.
-- Rollback: REVOKE INSERT ON ai_run_events FROM tatva_app;
GRANT INSERT ON ai_run_events TO tatva_app;
