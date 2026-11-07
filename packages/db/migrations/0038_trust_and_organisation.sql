-- 0038 trust and organisation: Track C Part 15 (TC-15, D-EV-01 to D-EV-04; decision log D-TC-122 to
-- D-TC-128). Every schema change of the Part in one file. Expand-only: three enum values, two columns and
-- two checks on `board_items`, one table and its grants. No existing row changes.
--
-- * TC15.1 (D-EV-01): `report_target` and `moderation_target` gain `library_design`, so a member can
--   report a library design (it has no member author: `reports.subject_user_id` stays NULL) and staff can
--   record a decision on it. An idea design is reported as its photo (`portfolio_image`), which already
--   holds the three-reporter hold and the staff path.
-- * TC15.2 (D-EV-02, D-EV-04): `board_item_kind` gains `library_design`. The item keeps its source in
--   `studio_design_id` and resolves on read through `library_designs_eligible` (Canvas rule 3): a removed,
--   expired, taken-down or unlicensed library design reads as unavailable with its snapshot. The source
--   is SET NULL if the design row ever goes. `item_note` is the optional "why I saved this" note on any
--   item, 1 to 280 characters, screened by the API like the board description (phones and links).
-- * TC15.3 (D-EV-03): `studio_preferences` holds a member's "Real projects only" choice. Personal data:
--   J-10 deletes the row (the user row stays as a tombstone, so the cascade alone never fires).
--
-- PostgreSQL cannot use an enum value inside the transaction that added it (D-MB3-01), and the migrator
-- runs each file in one transaction. The new checks therefore compare `kind::text`, which never reads
-- the new value as an enum, so one file is enough (D-TC-122).

ALTER TYPE report_target     ADD VALUE IF NOT EXISTS 'library_design';
ALTER TYPE moderation_target ADD VALUE IF NOT EXISTS 'library_design';
ALTER TYPE board_item_kind   ADD VALUE IF NOT EXISTS 'library_design';

ALTER TABLE board_items
  ADD COLUMN studio_design_id uuid REFERENCES studio_designs(id) ON DELETE SET NULL,
  ADD COLUMN item_note        text,
  ADD CONSTRAINT board_items_item_note_ck CHECK (item_note IS NULL OR char_length(item_note) BETWEEN 1 AND 280),
  ADD CONSTRAINT board_items_design_ck    CHECK (studio_design_id IS NULL OR kind::text = 'library_design'),
  DROP CONSTRAINT board_items_source_ck,
  -- 0015's branches unchanged, plus a library design, which may lose its source like an idea.
  ADD CONSTRAINT board_items_source_ck    CHECK (
      (kind = 'idea')
   OR (kind = 'product'         AND product_id IS NOT NULL)
   OR (kind = 'ai_design'       AND ai_run_output_id IS NOT NULL)
   OR (kind = 'own_photo')
   OR (kind = 'note'            AND note_text IS NOT NULL)
   OR (kind IN ('colour_swatch', 'material_swatch') AND swatch IS NOT NULL)
   OR (kind = 'label'           AND label_text IS NOT NULL)
   OR (kind::text = 'library_design'));

-- "Already on this board": one library design per board, as one photo per board (0015).
CREATE UNIQUE INDEX board_items_design_uq ON board_items (board_id, studio_design_id) WHERE studio_design_id IS NOT NULL;

CREATE TABLE studio_preferences (
  user_id            uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  real_projects_only boolean     NOT NULL DEFAULT false,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER studio_preferences_set_updated_at BEFORE UPDATE ON studio_preferences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE ON studio_preferences TO tatva_app;
GRANT SELECT, DELETE ON studio_preferences TO tatva_worker;
