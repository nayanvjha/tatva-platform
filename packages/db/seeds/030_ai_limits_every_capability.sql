-- Seed 030: Track C Part 15 (TC-15, D-EV-07, D-TC-129). A per-member limits row in `ai.limits` for every AI
-- capability, so the gateway's quota check runs for each one before any real provider exists (fail closed;
-- D-MB8-03 skipped the check while a row was absent). Idempotent; runs in every environment after every
-- migration. A key already present (TB-9's design_assistant row, or a value staff set) is kept: the seeded
-- object is merged under the stored one, so the stored value wins.
--
-- Every number below is an ESTIMATE, a conservative starting cap chosen by the CTO, not a measured figure and
-- not a budget. OD-08 (the founder's AI budget) replaces them. Counts are runs per member per period:
-- * room_analysis  10 per 7 days, warn at 8  (one room reading per photo; a few rooms a week)
-- * room_redesign   5 per 7 days, warn at 4  (image generation, the dearest capability once real)
-- * design_brief   10 per 7 days, warn at 8
-- * moodboard      10 per 7 days, warn at 8
-- * pro_brief      10 per 7 days, warn at 8  (professional capability, reserved, not built)
-- * boq_draft       5 per 7 days, warn at 4  (professional capability, reserved, not built)
-- * client_update  10 per 7 days, warn at 8  (professional capability, reserved, not built)
-- * design_assistant: TB-9's 60 per 7 days (seed 028) is kept, and added here only if it is missing.

INSERT INTO settings (key, value, description) VALUES
  ('ai.limits', '{}',
   'Per-member AI caps by capability. TC-15 (D-EV-07): a row for every capability, estimates until OD-08')
ON CONFLICT (key) DO NOTHING;

UPDATE settings
   SET value = '{
     "room_analysis":    {"count": 10, "period_days": 7, "warn_at": 8},
     "room_redesign":    {"count": 5,  "period_days": 7, "warn_at": 4},
     "design_brief":     {"count": 10, "period_days": 7, "warn_at": 8},
     "moodboard":        {"count": 10, "period_days": 7, "warn_at": 8},
     "pro_brief":        {"count": 10, "period_days": 7, "warn_at": 8},
     "boq_draft":        {"count": 5,  "period_days": 7, "warn_at": 4},
     "client_update":    {"count": 10, "period_days": 7, "warn_at": 8},
     "design_assistant": {"count": 60, "period_days": 7, "warn_at": 50}
   }'::jsonb || value
 WHERE key = 'ai.limits';
