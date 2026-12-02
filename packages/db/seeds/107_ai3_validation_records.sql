-- Seed 107 (AI3-10 engineering validation records and approvals, 2 Dec 2026). Idempotent; no
-- personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a staff change.
-- * features.validation_records: stored off. The Checks routes answer 404, and a scoped design
--   approval is refused, until the founder switches it on.
-- * validation.production_approvers: nobody. No one may record a structural or construction
--   approval until counsel reviews the wording (B-14) and the founder chooses who may (an engineer
--   credential is not checked today).
-- * validation_methods: the five methods the code runs, version 1, all DRAFT. An engineer approves
--   a method (D-AI2-08); until then every record of it is an indicator. The limits and sources
--   repeat the constants in @tatva/design engineering-checks.ts (a test keeps them equal).
INSERT INTO settings (key, value, description) VALUES
  ('features.validation_records', '{"enabled":false}',
   'AI3-10: engineering checks (validation records) in the Spec tab and scoped professional approvals; off until the founder switches it on'),
  ('validation.production_approvers', '{"policy":"nobody"}',
   'AI3-10: who may record a structural or construction approval; nobody until counsel reviews the wording and the founder decides')
ON CONFLICT (key) DO NOTHING;

INSERT INTO validation_methods (id, version, title, layer, description, limits, sources, status) VALUES
  ('beam.ss.udl', '1', 'Sag of a simply supported span under a uniform load', 4,
   'delta = 5 w L^4 / (384 E I). Seats: people x 1000 N over the bench length, limit span / 200. Shelves: books as a load per area, creep x 1.5, limit span / 300. Indicator only.',
   '{"seat_limit_ratio":200,"shelf_limit_ratio":300,"shelf_creep_factor":1.5,"load_per_person_n":1000}'::jsonb,
   '["TATVA-DOCS/27 doc 07 sections 4.1 to 4.4","TATVA-DOCS/27 doc 06 section 4.6"]'::jsonb, 'draft'),
  ('storage.tip.ratio', '1', 'Tip-over of tall storage', 4,
   'Height over depth above 2 means anchor to the wall. Indicator only.',
   '{"max_height_over_depth":2}'::jsonb,
   '["TATVA-DOCS/27 doc 07 section 5 rule 2","TATVA-DOCS/27 doc 06 tip-over row"]'::jsonb, 'draft'),
  ('chair.base.overhang', '1', 'Chair seat overhanging its feet', 4,
   'A 1112 N edge load times the overhang against the chair weight times half the base. Indicator only.',
   '{"edge_load_n":1112}'::jsonb,
   '["TATVA-DOCS/27 doc 07 section 5 rule 3","ADA 2010 s903.6 (F7)"]'::jsonb, 'draft'),
  ('rules.scene', '1', 'Room rule check', 3,
   'The room editor''s validator (clearances, circulation, openings) on the room made from the project.',
   '{}'::jsonb, '["packages/design/src/rules.ts"]'::jsonb, 'draft'),
  ('rules.furniture', '1', 'Furniture parameter check', 3,
   'Required parameters per furniture category and the FUR-* range rules (warnings only).',
   '{}'::jsonb, '["TATVA-DOCS/27 doc 06 section 3"]'::jsonb, 'draft')
ON CONFLICT (id, version) DO NOTHING;
