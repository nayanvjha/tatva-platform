-- 0042 Design Studio AI capabilities (DS-042, TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/PHASE-11-AI-ENGINE/
-- DS-042-studio-ai-capabilities.md; D-DS-200). Four values on the shared `ai_capability` enum: plan_brief, plan_edit,
-- plan_explain and plan_render. The migrator runs each file in one transaction, and a value added with
-- ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds it (as 0036 notes): nothing in this file uses
-- them. Seed 034 (its own transaction, after every migration) writes the settings and the prompt rows that name them.
-- Every switch stays off (MVP-D-003; OD-02, OD-03 and OD-08 open). Forward-only, additive.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'plan_brief';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'plan_edit';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'plan_explain';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'plan_render';
