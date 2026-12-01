-- Seed 100 (AI3-05 Tatva workflow router, 27 Nov 2026). Idempotent; runs in every environment. No
-- personal data, no secrets.
-- `ai.workflows.context`: when on for a capability (design_turn, design_spec, moodboard, design_brief), its
-- Claude call adds the active instruction rules of its workflow's domains and the top knowledge items to the
-- system text. Off, so live prompts do not change until staff switch it on through POST /admin/ai/settings
-- (`workflow_context`). ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
INSERT INTO settings (key, value, description) VALUES
  ('ai.workflows.context', '{"enabled":false,"capabilities":[]}',
   'AI3-05: rules and knowledge in the listed Claude capabilities; off until staff switch it on')
ON CONFLICT (key) DO NOTHING;
