-- 0068 Spatial Snapshot export (SI-006 server path, TATVA-DOCS/39-SPATIAL-INTELLIGENCE). The one-page
-- Spatial Snapshot PDF is made on the server by the `j39-spatial-snapshot` job on the `exports`
-- queue and kept like a drawing-sheet export: one `plan_exports` row with honest stages, the PDF
-- stored as a private `plan_export` file, deleted after delivery by the same sweep. The only change
-- is the new `kind`; the stages, failure reasons and the one-active-per-kind index already fit.
-- Additive and forward-only.

ALTER TABLE plan_exports DROP CONSTRAINT plan_exports_kind_ck;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_kind_ck
  CHECK (kind IN ('sheets', 'spatial_snapshot'));
