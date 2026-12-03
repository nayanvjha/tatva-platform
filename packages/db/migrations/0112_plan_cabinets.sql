-- 0112 modular cabinets (Scenario 2 W3.03). Cabinet runs live inside the plan scene
-- (`home_plan_versions.scene.cabinet_runs`, optional, contract only); no new table. Two checks widen:
-- * `plan_exports.kind` gains `cabinet_schedule`: the cabinet schedule PDF made by the
--   `j39-plan-cabinet-schedule` job on the `exports` queue, kept like a drawing-sheet export.
-- * `rate_card_items.category` gains `cabinets`, so a rate card can price the module and board
--   lines the plan BOQ now emits (W3.06 reads them).
-- Additive and forward-only. Rollback note: switch `features.plan_modules` off and unset the web's
-- PLAN_MODULES first (scenes keep their runs and still read), then,
-- only on a scratch database: DELETE FROM plan_exports WHERE kind = 'cabinet_schedule'; DELETE FROM
-- rate_card_items WHERE category = 'cabinets'; put back the two checks as written in 0109 and 0056.
-- On production the widened checks stay.

ALTER TABLE plan_exports DROP CONSTRAINT plan_exports_kind_ck;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_kind_ck
  CHECK (kind IN ('sheets', 'spatial_snapshot', 'a3_set', 'cabinet_schedule'));

ALTER TABLE rate_card_items DROP CONSTRAINT rate_card_items_cat_ck;
ALTER TABLE rate_card_items ADD CONSTRAINT rate_card_items_cat_ck
  CHECK (category IN ('flooring', 'skirting', 'wall_finish', 'ceiling', 'doors', 'windows',
                      'ventilators', 'electrical', 'furniture', 'walls', 'cabinets'));
