-- 0095 output level stored on export rows (Scenario 2 W1.01; AD-S2-10).
-- * Every export row keeps the level that was printed on the file when it was made, so a later change
--   to the artefact never rewrites what an issued file said. Live artefacts carry no level column: the
--   level is derived on read (`outputLevel` in @tatva/contracts).
-- * Nullable: rows made before this migration printed no level. A CHECK keeps the value 1 to 5.
-- * Additive only. Rollback: drop the four columns; reads fall back to the derived level.

ALTER TABLE board_exports ADD COLUMN output_level smallint
  CONSTRAINT board_exports_output_level_check CHECK (output_level BETWEEN 1 AND 5);
ALTER TABLE plan_exports ADD COLUMN output_level smallint
  CONSTRAINT plan_exports_output_level_check CHECK (output_level BETWEEN 1 AND 5);
ALTER TABLE redesign_exports ADD COLUMN output_level smallint
  CONSTRAINT redesign_exports_output_level_check CHECK (output_level BETWEEN 1 AND 5);
ALTER TABLE canvas_exports ADD COLUMN output_level smallint
  CONSTRAINT canvas_exports_output_level_check CHECK (output_level BETWEEN 1 AND 5);
