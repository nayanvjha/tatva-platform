-- Seed 128 (AHS-P02.8, part checks, 12 Dec 2026): the four `validation_methods` rows the plan part
-- checks record under. Idempotent (ON CONFLICT DO NOTHING, so a reseed never undoes a staff
-- change); no personal data, no secrets. All `draft`: an engineer approves a method (D-AI2-08),
-- and until then a record of it is an indicator, never a sign-off. Every tolerance in the limits
-- is a proposal (doc 20 section 8b, D-AHS-10), not a calibrated gate.
-- Layers follow TATVA-DOCS/42/05 section 2, checked on 12 Dec 2026 (doc 26 marked the mapping
-- Unknown): layer 2 is geometry and dimensions, layer 3 rule-based constraints. So the executor
-- inspection is layer 2, and the spec rules, the room clearances and the plan rules are layer 3
-- (doc 26 had proposed layer 2 for the spec rules and 3 for the inspection). The ids, versions and
-- layers repeat PART_CHECK_METHODS in @tatva/contracts (a test keeps them equal).
-- The repair cap `ai.limits.part_model.repairs` is not seeded: absent means 2.
INSERT INTO validation_methods (id, version, title, layer, description, limits, sources, status) VALUES
  ('part.spec_rules', '1', 'Furniture part spec rules', 3,
   'The family rules, the part spec contract and the compiler rules (PS-01 to PS-14, G-12, the cabinet rules) on a piece''s part spec. Indicator only.',
   '{}'::jsonb, '["TATVA-AI-HOUSES-SCULTA-RESEARCH doc 20 section 2"]'::jsonb, 'draft'),
  ('part.inspection', '1', 'Furniture part preview inspection', 2,
   'The geometry preview against the spec: closed parts, part boxes, outer box and scale, planar volumes, overlaps, declared contacts, floating parts and face counts (G-02 to G-09). Never strength or stability.',
   '{"bbox_mm":0.01,"envelope_mm":0.01,"scale":0.000001,"volume_rel":0.000000001,"intersection_mm3":1,"contact_gap_mm":0.5,"faces":20000}'::jsonb,
   '["TATVA-AI-HOUSES-SCULTA-RESEARCH doc 20 sections 3 and 8b (proposed tolerances)"]'::jsonb, 'draft'),
  ('part.room_clearance', '1', 'Furniture piece clearances in the room', 3,
   'The plan''s furniture clearance findings (clearanceZones on the piece''s size, which is its parts'' outer size). Shortfalls are warnings (D-BF-0901). Indicator only.',
   '{}'::jsonb, '["packages/design/src/plan/furniture/clearance.ts"]'::jsonb, 'draft'),
  ('plan.validate', '1', 'Plan rules on a furniture piece', 3,
   'The plan validator (plan-rules-2026.11-v2) findings that name the piece, and its size against its parts'' outer size. Indicator only.',
   '{}'::jsonb, '["packages/design/src/plan/validate.ts"]'::jsonb, 'draft')
ON CONFLICT (id, version) DO NOTHING;
