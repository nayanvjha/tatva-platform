-- 0110 exact product specification (Scenario 2 W3.01). A design names the real product for each
-- surface or element: maker, the maker's own code, finish, size or thickness, sheen and its source.
-- * `spec_colours`: one paint or colour code of a maker. `system` maker (the maker's own shade code),
--   ral or ncs. Every row carries a source kind (maker_published, licensed_table) and a reference:
--   a code without a source is never stored, so it can never be served (SPEC_CODE_UNSOURCED).
-- * `spec_items`: one specification line of a plan. The subject is a room floor, a wall face, a
--   ceiling or an element (a furniture piece); it points at exactly one of a catalogue variant, a
--   catalogue finish or a colour, all RESTRICT so a referenced product is never hard deleted.
--   State draft, proposed or locked (locked only by W3.02 after an approved sample). The versions
--   it was proposed and locked at are kept as numbers into the frozen home_plan_versions.
-- * Erasure (W0.02 decision, as 0090): a homeowner's erasure removes their plans whole, so the
--   lines go with their plan (CASCADE; plans are otherwise only soft-deleted). The author link is
--   SET NULL so another member's erasure never blocks on a line they wrote.
-- * Lines live beside the scene; `PlanRoomFinishes` stays the look on screen.
-- * Rollback: DROP TABLE spec_items; DROP TABLE spec_colours. No existing table changes.

CREATE TABLE spec_colours (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  maker_id    uuid        NOT NULL REFERENCES catalogue_makers(id) ON DELETE RESTRICT,
  system      text        NOT NULL,
  code        text        NOT NULL,
  name        text        NOT NULL,
  base        text,
  sheen       text,
  source_kind text        NOT NULL,
  source_ref  text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spec_colours_system_ck CHECK (system IN ('maker', 'ral', 'ncs')),
  CONSTRAINT spec_colours_code_ck   CHECK (char_length(code) BETWEEN 1 AND 40),
  CONSTRAINT spec_colours_name_ck   CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT spec_colours_base_ck   CHECK (base IS NULL OR char_length(base) BETWEEN 1 AND 60),
  CONSTRAINT spec_colours_sheen_ck  CHECK (sheen IS NULL OR char_length(sheen) BETWEEN 1 AND 40),
  CONSTRAINT spec_colours_source_ck CHECK (source_kind IN ('maker_published', 'licensed_table')
                                           AND char_length(btrim(source_ref)) BETWEEN 3 AND 300),
  CONSTRAINT spec_colours_code_uq   UNIQUE (maker_id, system, code)
);

CREATE TABLE spec_items (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id            uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  proposed_at_version integer,
  locked_at_version  integer,
  subject_kind       text        NOT NULL,
  subject_id         text        NOT NULL,
  variant_id         uuid        REFERENCES catalogue_variants(id) ON DELETE RESTRICT,
  finish_id          uuid        REFERENCES catalogue_finishes(id) ON DELETE RESTRICT,
  colour_id          uuid        REFERENCES spec_colours(id) ON DELETE RESTRICT,
  requires_exact     boolean     NOT NULL DEFAULT false,
  sheen              text,
  coats              smallint,
  notes              text,
  state              text        NOT NULL DEFAULT 'draft',
  created_by         uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spec_items_subject_kind_ck CHECK (subject_kind IN ('room_floor', 'wall_face', 'ceiling', 'element')),
  CONSTRAINT spec_items_subject_id_ck   CHECK (char_length(subject_id) BETWEEN 1 AND 120),
  CONSTRAINT spec_items_one_product_ck  CHECK (num_nonnulls(variant_id, finish_id, colour_id) = 1),
  CONSTRAINT spec_items_state_ck        CHECK (state IN ('draft', 'proposed', 'locked')),
  CONSTRAINT spec_items_versions_ck     CHECK ((proposed_at_version IS NULL OR proposed_at_version >= 1)
                                               AND (locked_at_version IS NULL OR locked_at_version >= 1)
                                               AND ((state = 'locked') = (locked_at_version IS NOT NULL))),
  CONSTRAINT spec_items_sheen_ck        CHECK (sheen IS NULL OR char_length(sheen) BETWEEN 1 AND 40),
  CONSTRAINT spec_items_coats_ck        CHECK (coats IS NULL OR coats BETWEEN 1 AND 9),
  CONSTRAINT spec_items_notes_ck        CHECK (notes IS NULL OR char_length(notes) BETWEEN 1 AND 500)
);
CREATE INDEX spec_items_subject_idx ON spec_items (plan_id, subject_kind, subject_id);
CREATE TRIGGER spec_items_set_updated_at BEFORE UPDATE ON spec_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT ON spec_colours TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON spec_items TO tatva_app;
GRANT SELECT ON spec_colours, spec_items TO tatva_worker;
-- J-10 erasure clears the author of a line the person wrote on another member's plan.
GRANT UPDATE (created_by) ON spec_items TO tatva_worker;
GRANT SELECT ON spec_colours, spec_items TO tatva_admin;
