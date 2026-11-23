-- Seed 055: AI Room Design Engine provider routes (ARD prompt 03B, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE; D-ARD-09,
-- D-ARD-24; canonical amendments 6 and 23). Idempotent; runs in every environment after every migration. No
-- secrets: keys are Railway variables added by the founder, and an adapter registers only when its key is set,
-- so a route that names an adapter without a key answers "not set up" honestly.
--
-- Number: 054 is held by the unmerged branch claude/si-spatial-intelligence-c76900 (054_spatial_calibration_
-- settings.sql), so this seed takes 055 (decision register note, 23 Nov 2026).
--
-- * ai.providers: `openai-image` and `fal` enabled, merged UNDER the stored value (`new || value`), so a value
--   staff set by hand is kept.
-- * ai.routes: new routes only where none exists (merged under the stored value):
--   room_edit           openai-image gpt-image-2, fallback gemini gemini-nano-banana-2.1
--   room_segment        fal fal-ai/sam-3/image (fal's terms allow training on inputs, so the registry refuses
--                       it for member photos and the route stays "not set up", D-ARD-09)
--   reference_analysis, design_spec, design_turn   anthropic claude-sonnet-5-5 (the model the staging text
--                       routes already use)
-- * room_redesign moves to the verified Gemini model `gemini-nano-banana-2.1` (image guide, read 23 Nov 2026)
--   with fallback openai-image gpt-image-2, ONLY when its model is still `gemini-2.5-flash-image` (deprecated,
--   shuts down 15 Mar 2027). Any other value, including the local fake route, is kept.
-- * Capability switches stay as seed 053 left them (off). plan_render keeps its route (not in this prompt).

INSERT INTO settings (key, value, description) VALUES
  ('ai.providers', '{}', 'MB-8: adapters allowed to run; real adapters are added after OD-03')
ON CONFLICT (key) DO NOTHING;
UPDATE settings
   SET value = '{"openai-image":{"enabled":true},"fal":{"enabled":true}}'::jsonb || value
 WHERE key = 'ai.providers';

INSERT INTO settings (key, value, description) VALUES
  ('ai.routes', '{}', 'MB-8: capability to adapter, model and region')
ON CONFLICT (key) DO NOTHING;
UPDATE settings
   SET value = '{
     "room_edit":          {"primary":"openai-image","model_id":"gpt-image-2","fallback":"gemini",
                            "fallback_model_id":"gemini-nano-banana-2.1","region":"global"},
     "room_segment":       {"primary":"fal","model_id":"fal-ai/sam-3/image","region":"global"},
     "reference_analysis": {"primary":"anthropic","model_id":"claude-sonnet-5-5","region":"global"},
     "design_spec":        {"primary":"anthropic","model_id":"claude-sonnet-5-5","region":"global"},
     "design_turn":        {"primary":"anthropic","model_id":"claude-sonnet-5-5","region":"global"}
   }'::jsonb || value
 WHERE key = 'ai.routes';

UPDATE settings
   SET value = jsonb_set(
         value,
         '{room_redesign}',
         (value -> 'room_redesign') || '{"model_id":"gemini-nano-banana-2.1","fallback":"openai-image",
                                         "fallback_model_id":"gpt-image-2"}'::jsonb)
 WHERE key = 'ai.routes'
   AND value -> 'room_redesign' ->> 'model_id' = 'gemini-2.5-flash-image';
