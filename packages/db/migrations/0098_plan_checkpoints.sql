-- 0098 named checkpoints on plan versions (Scenario 2 W1.08).
-- * `home_plan_versions.label`: a name for a moment in the plan ("Client approved layout"), 1 to 80
--   characters. Written only by the insert of a `checkpoint` version; versions stay frozen (0090),
--   so a label is never edited. To rename, name the point again.
-- * `kind` gains `checkpoint`: a new version that copies the saved scene with the label.
-- * Index for the newest-first checkpoint list.
-- * Additive only (the kind check is widened, every old value stays valid). Rollback: drop the index
--   and the column, and put the old kind check back once no checkpoint row exists.

ALTER TABLE home_plan_versions ADD COLUMN label text
  CONSTRAINT home_plan_versions_label_ck CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 80);

ALTER TABLE home_plan_versions DROP CONSTRAINT home_plan_versions_kind_ck;
ALTER TABLE home_plan_versions ADD CONSTRAINT home_plan_versions_kind_ck
  CHECK (kind IN ('save', 'autosave', 'restore', 'import', 'duplicate', 'alternative', 'checkpoint'));

CREATE INDEX home_plan_versions_label_idx ON home_plan_versions (plan_id, version DESC)
  WHERE label IS NOT NULL;
