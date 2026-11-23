-- Seed 053: AI Room Design Engine settings (ARD prompt 03A, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE; D-ARD-05,
-- D-ARD-06; canonical names "Settings keys"). Idempotent; runs in every environment after every migration
-- (0066 adds the enum values these rows name). New keys are inserted with ON CONFLICT DO NOTHING, so a value
-- staff set by hand is kept. JSON keys that already exist gain the new capabilities merged UNDER the stored
-- value (`new || value`), so a key already present wins and every other key is kept.
--
-- New settings keys (four). A dotted name in the canonical names list (`ai.reaper.stale_minutes`,
-- `ai.workspace.max_concepts`, `ai.checks.enabled`) is a field of its parent key, as `ai.retention_days.*`
-- already is (decision register note, 23 Nov 2026):
-- * ai.max_active_runs_per_user  3      active runs a member may hold across capabilities (gateway cap, D-ARD-06)
-- * ai.reaper                    {"stale_minutes": 15}   J-42 ends runs that have not moved for this long
-- * ai.workspace                 {"max_concepts": 4, "max_references": 3, "prompt_max_chars": 1000,
--                                 "edit_feather_px": 8}
-- * ai.checks                    {"enabled": false}      J-43 quality checks, off until P12
--
-- Merged into existing keys, one row per new capability (reference_analysis, design_spec, room_edit,
-- room_segment, design_turn, room_check). Every number is an ESTIMATE, a conservative starting value chosen by
-- the CTO, not a measured figure and not a budget:
-- * ai.capabilities: all six false. No seed turns any of them on.
-- * ai.limits (runs per member per 7 days, the room_redesign period of seed 030): room_edit 20 (warn at 18);
--   the text and segmentation steps 50 (warn at 45).
-- * ai.timeouts_ms: 120000 for the text and segmentation steps, 300000 for room_edit (the room_redesign value).
-- * ai.concurrency (J-30 jobs running at once per capability, enforced since 03A): room_edit 2,
--   room_segment 4, reference_analysis 2, design_spec 2, design_turn 4, room_check 2.

INSERT INTO settings (key, value, description) VALUES
  ('ai.max_active_runs_per_user', '3',
   'ARD 03A (D-ARD-06): active AI runs a member may hold at once across capabilities (one per capability)'),
  ('ai.reaper', '{"stale_minutes":15}',
   'ARD 03A (D-ARD-05): J-42 ends queued, running or partial runs that have not moved for this many minutes'),
  ('ai.workspace', '{"max_concepts":4,"max_references":3,"prompt_max_chars":1000,"edit_feather_px":8}',
   'ARD 03A: AI Redesign workspace limits (concepts per generation, reference pictures, prompt length, edit feather)'),
  ('ai.checks', '{"enabled":false}',
   'ARD 03A: J-43 output quality checks (informational), off until P12')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description) VALUES
  ('ai.capabilities', '{}',
   'TB-2 (D-TB-10): per-capability switches; a capability runs only with features.ai on, its switch on and not paused')
ON CONFLICT (key) DO NOTHING;
UPDATE settings
   SET value = '{"reference_analysis":false,"design_spec":false,"room_edit":false,"room_segment":false,
                 "design_turn":false,"room_check":false}'::jsonb || value
 WHERE key = 'ai.capabilities';

INSERT INTO settings (key, value, description) VALUES
  ('ai.limits', '{}',
   'Per-member AI caps by capability. TC-15 (D-EV-07): a row for every capability, estimates until OD-08')
ON CONFLICT (key) DO NOTHING;
UPDATE settings
   SET value = '{
     "reference_analysis": {"count": 50, "period_days": 7, "warn_at": 45},
     "design_spec":        {"count": 50, "period_days": 7, "warn_at": 45},
     "room_edit":          {"count": 20, "period_days": 7, "warn_at": 18},
     "room_segment":       {"count": 50, "period_days": 7, "warn_at": 45},
     "design_turn":        {"count": 50, "period_days": 7, "warn_at": 45},
     "room_check":         {"count": 50, "period_days": 7, "warn_at": 45}
   }'::jsonb || value
 WHERE key = 'ai.limits';

UPDATE settings
   SET value = '{"reference_analysis":120000,"design_spec":120000,"room_edit":300000,"room_segment":120000,
                 "design_turn":120000,"room_check":120000}'::jsonb || value
 WHERE key = 'ai.timeouts_ms';

UPDATE settings
   SET value = '{"reference_analysis":2,"design_spec":2,"room_edit":2,"room_segment":4,"design_turn":4,
                 "room_check":2}'::jsonb || value
 WHERE key = 'ai.concurrency';
