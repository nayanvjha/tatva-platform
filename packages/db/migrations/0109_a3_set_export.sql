-- 0109 combined A3 drawing set (Scenario 2 W2.10). One A3 PDF holding the whole drawing set of a
-- saved plan version (cover and sheet index, plans, elevations, sections, reflected ceiling plans,
-- schedules) is made by the `j39-plan-a3-set` job on the `exports` queue and kept like a
-- drawing-sheet export: one `plan_exports` row with honest stages, the PDF a private `plan_export`
-- file, removed by the same sweep.
-- * `plan_exports.kind` gains `a3_set`.
-- * `plan_exports.issue_id`: the W1.09 drawing issue the set prints (its revision letter and
--   approval state). Only an a3_set row may carry one. An issue is never deleted on its own (it
--   goes with its plan, and so does the export row), so SET NULL only guards a manual clean-up.
-- * Additive and forward-only. Rollback note: switch the route off first (code), then, if ever
--   needed on a scratch database: DELETE FROM plan_exports WHERE kind = 'a3_set'; drop the column
--   and its check; put back CHECK (kind IN ('sheets', 'spatial_snapshot')). On production the
--   widened check stays.

ALTER TABLE plan_exports DROP CONSTRAINT plan_exports_kind_ck;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_kind_ck
  CHECK (kind IN ('sheets', 'spatial_snapshot', 'a3_set'));

ALTER TABLE plan_exports
  ADD COLUMN issue_id uuid REFERENCES drawing_issues(id) ON DELETE SET NULL;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_issue_kind_ck
  CHECK (issue_id IS NULL OR kind = 'a3_set');
