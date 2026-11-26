-- Seed 088 (G-24, Track G credits; D-G-10 default). Idempotent; new keys and rows only, so anything staff
-- set by hand wins. No payments (MVP-D-002 not recorded).
--
-- * features.credits: stored off; the registry has testingDefault false, so the stored switch decides
--   everywhere (staging testers are not blocked from AI runs until staff give them credits).
-- * credits: starter_grant 0 (a one-time grant on first AI use; the founder sets the amount).
-- * ai.fx.inr_per_usd (TD-22): 95.71, the Year-1 Technology Budget v2.0 rate the adapters already used.
--   An ESTIMATE, not a market rate read today; staff update it with a source and date.
-- * credit_prices, all PROVISIONAL (no live run cost exists: the image key D-EC-03 is not supplied). Rule
--   (contracts creditsFromCost): one credit per ten rupees of estimated provider cost, rounded up, at least
--   one. Inputs: the openai-image adapter's own estimate() for a 1536x1024 picture at medium quality on
--   26 Nov 2026 (gpt-image-2 USD 0.041 per image and USD 8 per million input image tokens, both read
--   23 Nov 2026 from OpenAI's pages as recorded in openai-image.ts, at 95.71 INR/USD):
--     room_redesign (three concepts) 1,300 paise -> 2 credits; room_edit (with mask) 638 -> 1;
--     image_generate 515 -> 1; image_outpaint 638 -> 1; image_enhance 515 -> 1; image_upscale 515 -> 1;
--     plan_render (one concept, as room_edit without a mask) 515 -> 1.
--   Text and reading capabilities (analysis, briefs, assistant, plan words) have no row: they are free.
INSERT INTO settings (key, value, description) VALUES
  ('features.credits', '{"enabled":false}', 'Credits (G-24): balances, charging and staff grants; no payments (MVP-D-002)'),
  ('credits', '{"starter_grant":0}', 'Credits (G-24): one-time grant on first AI use; 0 until the founder sets it'),
  ('ai.fx.inr_per_usd', '{"inr_per_usd":95.71,"source":"Year-1 Technology Budget v2.0 (an estimate, not a market rate)","read":"2026-11-20"}',
   'AI (G-24, TD-22): rupees per US dollar for every adapter cost estimate')
ON CONFLICT (key) DO NOTHING;

INSERT INTO credit_prices (capability, credits, provisional, basis) VALUES
  ('room_redesign', 2, true, 'Provisional: openai-image estimate 1,300 paise for three medium 1536x1024 concepts (26 Nov 2026), one credit per 10 rupees'),
  ('room_edit', 1, true, 'Provisional: openai-image estimate 638 paise for one medium masked edit (26 Nov 2026), one credit per 10 rupees'),
  ('image_generate', 1, true, 'Provisional: openai-image estimate 515 paise for one medium picture (26 Nov 2026), one credit per 10 rupees'),
  ('image_outpaint', 1, true, 'Provisional: openai-image estimate 638 paise for one medium masked picture (26 Nov 2026), one credit per 10 rupees'),
  ('image_enhance', 1, true, 'Provisional: openai-image estimate 515 paise for one medium picture (26 Nov 2026), one credit per 10 rupees'),
  ('image_upscale', 1, true, 'Provisional: openai-image estimate 515 paise for one medium picture (26 Nov 2026), one credit per 10 rupees'),
  ('plan_render', 1, true, 'Provisional: openai-image estimate 515 paise for one medium picture (26 Nov 2026), one credit per 10 rupees')
ON CONFLICT (capability) DO NOTHING;
