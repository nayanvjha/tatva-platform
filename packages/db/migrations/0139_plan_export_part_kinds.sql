-- 0139 piece exports (AHS-P03.5, TATVA-AI-HOUSES-SCULTA-RESEARCH doc 25 section 4). `plan_exports.kind`
-- gains `part_glb` (one furniture piece's 3D preview as a GLB, one node per part, labelled
-- "Geometry preview, not manufacturing-ready") and `step_draft` (the same checked geometry as a
-- STEP draft, labelled "Draft solid, not engineering-approved"), made by the `geom-export` job on
-- the `exports` queue and kept like any plan export (a private `plan_export` file, the J-39 sweep).
-- The piece id is in `options.object_id`. Stages and failure reasons reuse the existing values.
-- Additive and forward-only. Rollback note: switch `features.part_model` off first (the route then
-- answers 404 and nothing is queued); only on a scratch database: DELETE FROM plan_exports WHERE
-- kind IN ('part_glb', 'step_draft'); put back the check as written in 0112. On production the
-- widened check stays.
ALTER TABLE plan_exports DROP CONSTRAINT plan_exports_kind_ck;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_kind_ck
  CHECK (kind IN ('sheets', 'spatial_snapshot', 'a3_set', 'cabinet_schedule', 'part_glb', 'step_draft'));
