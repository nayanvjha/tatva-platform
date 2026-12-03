-- 0113 wall panels (Scenario 2 W3.05). Panel designs live inside the plan scene
-- (`home_plan_versions.scene.panel_designs`, optional, contract only); no new table.
-- * `rate_card_items.category` gains `panels`, so a rate card can price the panel lines the plan
--   BOQ now emits (W3.06 reads them).
-- Additive and forward-only. Rollback note: switch `features.plan_panels` off and unset the web's
-- PLAN_PANELS first (scenes keep their designs and still read), then, only on a scratch database:
-- DELETE FROM rate_card_items WHERE category = 'panels'; put back the check as written in 0112.
-- On production the widened check stays.

ALTER TABLE rate_card_items DROP CONSTRAINT rate_card_items_cat_ck;
ALTER TABLE rate_card_items ADD CONSTRAINT rate_card_items_cat_ck
  CHECK (category IN ('flooring', 'skirting', 'wall_finish', 'ceiling', 'doors', 'windows',
                      'ventilators', 'electrical', 'furniture', 'walls', 'cabinets', 'panels'));
