-- 0114 estimate lines filled from a plan (Scenario 2 W3.06).
-- * `project_estimate_lines.source` may now be kind `plan` (plan_id, plan_version, boq_line_id and,
--   when a rate card priced it, rate_card_id and band).
-- * `source_ref` and `source_plan_version` are generated from that source (stored), so a draft copied
--   from a sent version and the freeze trigger keep working unchanged; an index on
--   (project_id, version, source_ref) serves the repeated-fill check.
-- No money columns. Additive and forward-only. Rollback note (scratch database only): drop the index
-- and the two columns, DELETE lines whose source kind is plan from draft versions, put back the 0041
-- source check. Sent versions keep their lines (frozen).

ALTER TABLE project_estimate_lines DROP CONSTRAINT project_estimate_lines_source_ck;
ALTER TABLE project_estimate_lines ADD CONSTRAINT project_estimate_lines_source_ck
  CHECK (source IS NULL OR (jsonb_typeof(source) = 'object'
                            AND source->>'kind' IN ('design', 'quotation', 'plan')));

ALTER TABLE project_estimate_lines
  ADD COLUMN source_ref text
    GENERATED ALWAYS AS (CASE WHEN source->>'kind' = 'plan' THEN source->>'boq_line_id' END) STORED,
  ADD COLUMN source_plan_version integer
    GENERATED ALWAYS AS (CASE WHEN source->>'kind' = 'plan'
                              THEN (source->>'plan_version')::integer END) STORED;

CREATE INDEX project_estimate_lines_source_ref_idx
  ON project_estimate_lines (project_id, version, source_ref) WHERE source_ref IS NOT NULL;
