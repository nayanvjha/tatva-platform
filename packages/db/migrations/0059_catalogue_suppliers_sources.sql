-- 0059 catalogue suppliers, sources and review (EC-004, TATVA-DOCS/36 Prompt 004). Extends the
-- BF-092 catalogue (0050, 0051) instead of building a second one. D-EC-05 (decided, delegated 21 Nov
-- 2026): catalogue sources are named suppliers who give written permission; nothing is copied from
-- a website; until a permission is on file the catalogue holds only Tatva's own records. D-EC-06:
-- suppliers are their own organisation, onboarded by staff (not a professional sub-type).
--
-- What this adds:
-- * `catalogue_suppliers`: the supplier organisation (staff-onboarded; contact details are staff data).
-- * `catalogue_sources`: where a product record comes from (Tatva's own, a supplier's sheet, a
--   supplier's own entry, a maker's specification).
-- * `catalogue_source_permissions`: the written-permission record for a source, with each permitted
--   use kept separately (display, download, transformation, commercial use, AI training), the
--   evidence reference, expiry and removal terms. Revoked, never deleted.
-- * `catalogue_products` gains source, supplier, description, a review state (members see only
--   `approved`), a version number and `merged_into_id`; `catalogue_variants` gains the maker's SKU and
--   GTIN (both unique when present, for de-duplication); `catalogue_prices` gains `source_id`.
-- * `catalogue_product_events`: the product's history (every create, correction, review, merge,
--   retire and restore), append-only.
-- * `catalogue_product_images` and `catalogue_variant_assets` (3D slots), each tied to a permission.
--
-- Backfill: one `tatva_own` source, "Tatva demo templates"; the 17 demo products are approved under
-- it. Any other product already stored waits in review with no source, so nothing without a
-- permission on file stays visible to members (D-EC-05). New rows start `in_review` (the import's
-- INSERT does not name the column).
--
-- Staff data, not member data: account deletion is unaffected; a staff member's deletion sets the
-- staff columns to null (as 0050).
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one in this order, losing only the rows these tables hold:
--   DROP TABLE catalogue_variant_assets, catalogue_product_images, catalogue_product_events;
--   ALTER TABLE catalogue_prices DROP COLUMN source_id;
--   ALTER TABLE catalogue_variants DROP COLUMN maker_sku, DROP COLUMN gtin;
--   ALTER TABLE catalogue_products DROP COLUMN source_id, DROP COLUMN supplier_id, DROP COLUMN
--     description, DROP COLUMN review_state, DROP COLUMN review_note, DROP COLUMN reviewed_at,
--     DROP COLUMN reviewed_by_staff, DROP COLUMN version, DROP COLUMN merged_into_id;
--   DROP TABLE catalogue_source_permissions, catalogue_sources, catalogue_suppliers;
-- Every existing column and row of 0050 and 0051 is untouched, so the BF-092 code keeps working
-- after such a reversal.

CREATE TABLE catalogue_suppliers (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text        NOT NULL UNIQUE,
  name               text        NOT NULL,
  legal_name         text,
  city               text,
  contact_name       text,
  contact_phone      text,
  contact_email      text,
  status             text        NOT NULL DEFAULT 'onboarding',
  verified_at        timestamptz,
  verified_by_staff  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  notes              text,
  created_by_staff   uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_suppliers_slug_ck     CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_suppliers_name_ck     CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT catalogue_suppliers_legal_ck    CHECK (legal_name IS NULL OR char_length(legal_name) BETWEEN 2 AND 200),
  CONSTRAINT catalogue_suppliers_city_ck     CHECK (city IS NULL OR city ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_suppliers_contact_ck  CHECK (contact_name IS NULL OR char_length(contact_name) BETWEEN 1 AND 120),
  CONSTRAINT catalogue_suppliers_phone_ck    CHECK (contact_phone IS NULL OR contact_phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT catalogue_suppliers_email_ck    CHECK (contact_email IS NULL OR (char_length(contact_email) <= 200 AND contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  CONSTRAINT catalogue_suppliers_status_ck   CHECK (status IN ('onboarding', 'active', 'paused', 'ended')),
  -- A supplier is listed (active) only after a staff member verified it.
  CONSTRAINT catalogue_suppliers_verified_ck CHECK (status <> 'active' OR verified_at IS NOT NULL),
  CONSTRAINT catalogue_suppliers_notes_ck    CHECK (notes IS NULL OR char_length(notes) <= 2000)
);
CREATE TRIGGER catalogue_suppliers_set_updated_at BEFORE UPDATE ON catalogue_suppliers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX catalogue_suppliers_name_trgm ON catalogue_suppliers USING gin (lower(name) gin_trgm_ops);

CREATE TABLE catalogue_sources (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind              text        NOT NULL,
  name              text        NOT NULL,
  supplier_id       uuid        REFERENCES catalogue_suppliers(id) ON DELETE RESTRICT,
  maker_id          uuid        REFERENCES catalogue_makers(id) ON DELETE RESTRICT,
  status            text        NOT NULL DEFAULT 'active',
  notes             text,
  created_by_staff  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_sources_kind_ck   CHECK (kind IN ('tatva_own', 'supplier_sheet', 'supplier_entry', 'maker_specification')),
  CONSTRAINT catalogue_sources_name_ck   CHECK (char_length(name) BETWEEN 2 AND 120),
  -- D-EC-05 and Part 2 A: never a social or pin site as a product source.
  CONSTRAINT catalogue_sources_never_ck  CHECK (lower(name) !~ '(pinterest|instagram|houzz)'),
  CONSTRAINT catalogue_sources_owner_ck  CHECK (
    (kind = 'tatva_own' AND supplier_id IS NULL AND maker_id IS NULL)
    OR (kind IN ('supplier_sheet', 'supplier_entry') AND supplier_id IS NOT NULL)
    OR (kind = 'maker_specification' AND maker_id IS NOT NULL)),
  CONSTRAINT catalogue_sources_status_ck CHECK (status IN ('active', 'paused', 'ended')),
  CONSTRAINT catalogue_sources_notes_ck  CHECK (notes IS NULL OR char_length(notes) <= 2000)
);
CREATE TRIGGER catalogue_sources_set_updated_at BEFORE UPDATE ON catalogue_sources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX catalogue_sources_supplier_idx ON catalogue_sources (supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX catalogue_sources_maker_idx ON catalogue_sources (maker_id) WHERE maker_id IS NOT NULL;

CREATE TABLE catalogue_source_permissions (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id           uuid        NOT NULL REFERENCES catalogue_sources(id) ON DELETE RESTRICT,
  granted_by_name     text        NOT NULL,
  granted_by_role     text,
  granted_on          date        NOT NULL,
  evidence_ref        text        NOT NULL,
  evidence_file_id    uuid        REFERENCES files(id) ON DELETE RESTRICT,
  allow_display       boolean     NOT NULL,
  allow_download      boolean     NOT NULL,
  allow_transform     boolean     NOT NULL,
  allow_commercial    boolean     NOT NULL,
  allow_ai_training   boolean     NOT NULL DEFAULT false,
  attribution_text    text,
  expires_on          date,
  removal_terms       text,
  recorded_by_staff   uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz,
  revoked_by_staff    uuid        REFERENCES staff(id) ON DELETE SET NULL,
  revoked_reason      text,
  CONSTRAINT catalogue_permissions_granter_ck  CHECK (char_length(granted_by_name) BETWEEN 2 AND 120),
  CONSTRAINT catalogue_permissions_role_ck     CHECK (granted_by_role IS NULL OR char_length(granted_by_role) BETWEEN 1 AND 120),
  CONSTRAINT catalogue_permissions_evidence_ck CHECK (char_length(evidence_ref) BETWEEN 4 AND 300),
  CONSTRAINT catalogue_permissions_attr_ck     CHECK (attribution_text IS NULL OR char_length(attribution_text) BETWEEN 1 AND 300),
  CONSTRAINT catalogue_permissions_window_ck   CHECK (expires_on IS NULL OR expires_on > granted_on),
  CONSTRAINT catalogue_permissions_removal_ck  CHECK (removal_terms IS NULL OR char_length(removal_terms) <= 1000),
  CONSTRAINT catalogue_permissions_revoke_ck   CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT catalogue_permissions_reason_ck   CHECK (revoked_reason IS NULL OR char_length(revoked_reason) BETWEEN 3 AND 500)
);
CREATE INDEX catalogue_permissions_source_idx ON catalogue_source_permissions (source_id)
  WHERE revoked_at IS NULL;
CREATE INDEX catalogue_permissions_expiry_idx ON catalogue_source_permissions (expires_on)
  WHERE revoked_at IS NULL AND expires_on IS NOT NULL;
-- A permission is a record: only the revoke columns ever change.
CREATE FUNCTION catalogue_permissions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked catalogue permission is never changed';
  END IF;
  IF (NEW.source_id, NEW.granted_by_name, NEW.granted_by_role, NEW.granted_on, NEW.evidence_ref,
      NEW.evidence_file_id, NEW.allow_display, NEW.allow_download, NEW.allow_transform,
      NEW.allow_commercial, NEW.allow_ai_training, NEW.attribution_text, NEW.expires_on,
      NEW.removal_terms, NEW.recorded_by_staff, NEW.created_at)
     IS DISTINCT FROM
     (OLD.source_id, OLD.granted_by_name, OLD.granted_by_role, OLD.granted_on, OLD.evidence_ref,
      OLD.evidence_file_id, OLD.allow_display, OLD.allow_download, OLD.allow_transform,
      OLD.allow_commercial, OLD.allow_ai_training, OLD.attribution_text, OLD.expires_on,
      OLD.removal_terms, OLD.recorded_by_staff, OLD.created_at) THEN
    RAISE EXCEPTION 'a catalogue permission is never edited; record a new one and revoke the old';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER catalogue_permissions_guard BEFORE UPDATE ON catalogue_source_permissions
  FOR EACH ROW EXECUTE FUNCTION catalogue_permissions_guard();

ALTER TABLE catalogue_products
  ADD COLUMN source_id          uuid        REFERENCES catalogue_sources(id) ON DELETE RESTRICT,
  ADD COLUMN supplier_id        uuid        REFERENCES catalogue_suppliers(id) ON DELETE RESTRICT,
  ADD COLUMN description        text,
  ADD COLUMN review_state       text        NOT NULL DEFAULT 'in_review',
  ADD COLUMN review_note        text,
  ADD COLUMN reviewed_at        timestamptz,
  ADD COLUMN reviewed_by_staff  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  ADD COLUMN version            integer     NOT NULL DEFAULT 1,
  ADD COLUMN merged_into_id     uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL;

-- Backfill before the checks: Tatva's own source, and the demo products approved under it.
INSERT INTO catalogue_sources (kind, name, notes)
VALUES ('tatva_own', 'Tatva demo templates',
        'The room designer''s demo items (0050). Tatva-made sizes, not products for sale.');
UPDATE catalogue_products p
   SET review_state = 'approved',
       reviewed_at = now(),
       source_id = (SELECT id FROM catalogue_sources WHERE kind = 'tatva_own' AND name = 'Tatva demo templates')
  FROM catalogue_makers m
 WHERE m.id = p.maker_id AND m.slug = 'tatva-demo';

ALTER TABLE catalogue_products
  ADD CONSTRAINT catalogue_products_review_ck   CHECK (review_state IN ('in_review', 'approved', 'rejected')),
  -- Approval needs a source; the service also checks the source has a permission on file.
  ADD CONSTRAINT catalogue_products_approved_ck CHECK (review_state <> 'approved' OR source_id IS NOT NULL),
  ADD CONSTRAINT catalogue_products_rejected_ck CHECK (review_state <> 'rejected' OR review_note IS NOT NULL),
  ADD CONSTRAINT catalogue_products_note_ck     CHECK (review_note IS NULL OR char_length(review_note) BETWEEN 3 AND 500),
  ADD CONSTRAINT catalogue_products_desc_ck     CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 2000),
  ADD CONSTRAINT catalogue_products_version_ck  CHECK (version >= 1),
  ADD CONSTRAINT catalogue_products_merge_ck    CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND status = 'retired'));
CREATE INDEX catalogue_products_review_idx ON catalogue_products (review_state, updated_at DESC);
CREATE INDEX catalogue_products_supplier_idx ON catalogue_products (supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX catalogue_products_source_idx ON catalogue_products (source_id) WHERE source_id IS NOT NULL;

ALTER TABLE catalogue_variants
  ADD COLUMN maker_sku text,
  ADD COLUMN gtin      text,
  ADD CONSTRAINT catalogue_variants_sku_ck  CHECK (maker_sku IS NULL OR char_length(maker_sku) BETWEEN 1 AND 60),
  ADD CONSTRAINT catalogue_variants_gtin_ck CHECK (gtin IS NULL OR gtin ~ '^([0-9]{8}|[0-9]{12,14})$');
-- De-duplication: one variant per GTIN, and per maker SKU within a product's maker (checked through
-- the product in the service, since the maker lives on the product).
CREATE UNIQUE INDEX catalogue_variants_gtin_uq ON catalogue_variants (gtin) WHERE gtin IS NOT NULL;
CREATE INDEX catalogue_variants_sku_idx ON catalogue_variants (lower(maker_sku)) WHERE maker_sku IS NOT NULL;

ALTER TABLE catalogue_prices
  ADD COLUMN source_id uuid REFERENCES catalogue_sources(id) ON DELETE RESTRICT;

CREATE TABLE catalogue_product_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  uuid        NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
  version     integer     NOT NULL,
  kind        text        NOT NULL,
  staff_id    uuid        REFERENCES staff(id) ON DELETE SET NULL,
  reason      text,
  changes     jsonb       NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_events_kind_ck    CHECK (kind IN ('created', 'imported', 'corrected', 'approved',
    'rejected', 'retired', 'restored', 'merged_away', 'merged_in', 'price_added', 'availability_set',
    'image_added', 'image_removed')),
  CONSTRAINT catalogue_events_reason_ck  CHECK (reason IS NULL OR char_length(reason) <= 500),
  CONSTRAINT catalogue_events_changes_ck CHECK (jsonb_typeof(changes) = 'object')
);
CREATE INDEX catalogue_events_product_idx ON catalogue_product_events (product_id, id DESC);

CREATE TABLE catalogue_product_images (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id        uuid        NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
  file_id           uuid        NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  permission_id     uuid        NOT NULL REFERENCES catalogue_source_permissions(id) ON DELETE RESTRICT,
  alt_text          text        NOT NULL,
  position          smallint    NOT NULL DEFAULT 0,
  created_by_staff  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_images_alt_ck  CHECK (char_length(alt_text) BETWEEN 3 AND 200),
  CONSTRAINT catalogue_images_pos_ck  CHECK (position BETWEEN 0 AND 19)
);
CREATE UNIQUE INDEX catalogue_images_product_file_uq ON catalogue_product_images (product_id, file_id);
CREATE INDEX catalogue_images_permission_idx ON catalogue_product_images (permission_id);

-- 3D and plan-symbol slots of a variant: a row exists only once a permitted file is attached; an
-- empty slot reads as "No 3D model yet" (no product has a model today, D-EC-1305).
CREATE TABLE catalogue_variant_assets (
  variant_id     uuid        NOT NULL REFERENCES catalogue_variants(id) ON DELETE CASCADE,
  kind           text        NOT NULL,
  file_id        uuid        NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  permission_id  uuid        NOT NULL REFERENCES catalogue_source_permissions(id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (variant_id, kind),
  CONSTRAINT catalogue_assets_kind_ck CHECK (kind IN ('model_glb', 'model_usdz', 'plan_symbol'))
);
CREATE INDEX catalogue_assets_permission_idx ON catalogue_variant_assets (permission_id);

-- Grants (as 0050). Members read through `tatva_app`: the supplier's public columns only (never
-- the contact details or notes), the source and permission columns the visibility rule needs,
-- images and asset slots. Staff write as `tatva_admin`. Permissions and events are records: no
-- DELETE for anyone; events take no UPDATE either.
GRANT SELECT (id, slug, name, city, status) ON catalogue_suppliers TO tatva_app;
GRANT SELECT (id, kind, name, supplier_id, maker_id, status) ON catalogue_sources TO tatva_app;
GRANT SELECT (id, source_id, allow_display, attribution_text, expires_on, revoked_at)
  ON catalogue_source_permissions TO tatva_app;
GRANT SELECT ON catalogue_product_images, catalogue_variant_assets TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON catalogue_suppliers, catalogue_sources, catalogue_source_permissions
  TO tatva_admin;
GRANT SELECT, INSERT ON catalogue_product_events TO tatva_admin;
GRANT SELECT, INSERT, DELETE ON catalogue_product_images, catalogue_variant_assets TO tatva_admin;
