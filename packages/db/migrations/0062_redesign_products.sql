-- 0062 product-aware redesign (EC-010, TATVA-DOCS/36 Prompt 010). Builds on 0046 (room redesigns),
-- 0059 (catalogue images under a written permission) and 0061 (search tags).
--
-- What this adds:
-- * `ai_runs.reference_file_ids`: catalogue product photos sent to the image model beside the
--   member's own input files. They are not the member's files, so they are kept apart from
--   `input_file_ids` (whose owner check stays as it is). The API sends only photos whose permission
--   is in force and allows changes (`allow_transform`, D-EC-1002); the worker checks again before
--   the call. "Exact product" is decided from this column, never from what was asked (spec 12.5).
-- * `room_redesign_matches`: per redesign, the room and the categories products were matched for,
--   with the colour, material and width the person gave (stored facts only, no score).
-- * `room_redesign_products`: the products chosen for a redesign, in the order their photos were
--   sent, and the photo sent (`image_file_id`, null when the permission does not allow changes, so
--   the product can only be "Similar").
--
-- Rows go with the redesign (ON DELETE CASCADE), and so with the run, project and member. A product
-- is never deleted (it is retired), so the product reference cascades only for tidiness.
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one, losing only the matches:
--   DROP TABLE room_redesign_products, room_redesign_matches;
--   ALTER TABLE ai_runs DROP COLUMN reference_file_ids;

ALTER TABLE ai_runs
  ADD COLUMN reference_file_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ai_runs_reference_files_ck CHECK (cardinality(reference_file_ids) <= 3);

CREATE TABLE room_redesign_matches (
  run_id        uuid        PRIMARY KEY REFERENCES room_redesigns(run_id) ON DELETE CASCADE,
  room          text,
  categories    text[]      NOT NULL DEFAULT '{}',
  colour        text,
  material      text,
  max_width_mm  integer,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_redesign_matches_room_ck CHECK (
    room IS NULL OR room IN ('living', 'bedroom', 'dining', 'kitchen', 'study', 'entrance', 'bath')),
  CONSTRAINT room_redesign_matches_categories_ck CHECK (cardinality(categories) <= 12),
  CONSTRAINT room_redesign_matches_width_ck CHECK (
    max_width_mm IS NULL OR max_width_mm BETWEEN 300 AND 20000)
);

CREATE TABLE room_redesign_products (
  run_id         uuid        NOT NULL REFERENCES room_redesigns(run_id) ON DELETE CASCADE,
  product_id     uuid        NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
  category       text        NOT NULL,
  position       smallint    NOT NULL,
  image_file_id  uuid        REFERENCES files(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, product_id),
  CONSTRAINT room_redesign_products_pos_ck CHECK (position BETWEEN 0 AND 2)
);
CREATE INDEX room_redesign_products_product_idx ON room_redesign_products (product_id);

-- Grants as 0046: members write their own through the API; staff and the worker read and delete.
-- The worker reads the permission's `allow_transform` (0060 granted it SELECT on the table); the
-- member role gets that one column so the API's member reads can check it too.
GRANT SELECT, INSERT, DELETE ON room_redesign_matches, room_redesign_products TO tatva_app;
GRANT SELECT, DELETE ON room_redesign_matches, room_redesign_products TO tatva_admin, tatva_worker;
GRANT SELECT (allow_transform, granted_on) ON catalogue_source_permissions TO tatva_app;
