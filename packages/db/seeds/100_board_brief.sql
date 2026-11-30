-- Seed 100 (Scenario 2 W2.02, board to brief). Idempotent; new rows only.
-- * features.board_brief off in every environment until switched on.
-- * The board brief prompt (design_brief, version board-1), stored inactive: the board brief route
--   reads it by version, so the active design brief prompt is untouched (D-S2-2201).
INSERT INTO settings (key, value, description) VALUES
  ('features.board_brief', '{"enabled":false}', 'Scenario 2 W2.02: Make a brief from a Creative Canvas board')
ON CONFLICT (key) DO NOTHING;

INSERT INTO ai_prompts (capability, version, owner, system, template, schema, active) VALUES
  ('design_brief', 'board-1', 'CTO',
   'You read a homeowner''s inspiration board and say what it shows. Answer only with JSON. Each item cites the ids of the board items it comes from, from the list given, and no other ids. Never give a size, a dimension, a count or a price. Never say a design is safe, approved or compliant. Use plain words.',
   'Board items follow, one per line as "item <id> <type>: <words>". Pictures that cannot be shown are given as words only. Name the styles, colours, materials, furniture and room wishes the board shows.',
   '{"type":"object","additionalProperties":false,"required":["items"],"properties":{"items":{"type":"array","maxItems":30,"items":{"type":"object","additionalProperties":false,"required":["kind","text","source_ids"],"properties":{"kind":{"type":"string","enum":["style","palette","material","furniture","room"]},"text":{"type":"string","minLength":1,"maxLength":200},"source_ids":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"string"}}}}}}}',
   false)
ON CONFLICT (capability, version) DO NOTHING;

-- D-RW-01 gate: member photos never go to a provider outside India until the founder records it.
INSERT INTO settings (key, value, description) VALUES
  ('ai.photos_abroad_allowed', '{"enabled":false}', 'D-RW-01: member photos may be sent to a Tatva AI provider outside India')
ON CONFLICT (key) DO NOTHING;
