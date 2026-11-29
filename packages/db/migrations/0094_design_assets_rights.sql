-- 0094 one asset and licence model (Scenario 2 W0.06; AD-S2-07; TATVA-DOCS/45 doc 02 section 3, D-AL-02).
-- * `file_purpose` gains `design_asset` (a 3D model, texture or plan reference file). The value is
--   added first and never used in this file: everything below compares `purpose::text`.
-- * Redistribution, a right neither source recorded: `content_licences.allowed_redistribution` and
--   `catalogue_source_permissions.allow_redistribution`, both default false. The two record guards are
--   replaced so the new column is as immutable as the other terms.
-- * Licence type `purchased-unverified`: a bought or downloaded bundle whose terms nobody has checked.
--   Every permission on such a row must be false (doc 45/02 section 4).
-- * `design_assets`: models, materials, environments and plan references, a sibling of
--   `library_assets` (which keeps its own rules). Same lifecycle states; a row past
--   `awaiting_permission` names a licence or a catalogue permission (CHECK), and an approved or
--   published row needs that right to allow display and be in force (trigger, RIGHTS_REQUIRED).
--   A supplier's 3D upload for a variant slot is a row here until the worker validates it; the slot
--   in `catalogue_variant_assets` is filled only on a pass.
-- * `asset_rights_v`: the one rights answer for every stored asset (library images, design assets,
--   catalogue photos, variant slots, finish maps). A right a source does not record reads false.
--   It exposes no evidence or granter columns.
-- Rollback (forward migration): DROP VIEW asset_rights_v; DROP TABLE design_assets; DROP FUNCTION
-- design_assets_rights_guard. The redistribution columns, the licence type and the enum value stay.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'design_asset';

ALTER TABLE content_licences
  ADD COLUMN allowed_redistribution boolean NOT NULL DEFAULT false;
ALTER TABLE catalogue_source_permissions
  ADD COLUMN allow_redistribution boolean NOT NULL DEFAULT false;

ALTER TABLE content_licences DROP CONSTRAINT content_licences_type_ck;
ALTER TABLE content_licences
  ADD CONSTRAINT content_licences_type_ck CHECK (licence_type IN (
    'pixabay', 'pexels', 'unsplash', 'cc-by-4.0', 'cc-by-sa-4.0', 'cc0', 'pdm', 'tatva-commission',
    'tatva-assignment', 'written-licence', 'contributor-agreement', 'manufacturer-agreement',
    'creator-agreement', 'purchased-unverified')),
  ADD CONSTRAINT content_licences_unverified_ck CHECK (licence_type <> 'purchased-unverified' OR NOT (
    allowed_display OR allowed_commercial OR allowed_edit OR allowed_ai_features
    OR allowed_ai_training OR allowed_redistribution));

CREATE OR REPLACE FUNCTION content_licences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'content_licences rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.source_id, NEW.licence_type, NEW.rights_holder, NEW.creator_name, NEW.original_source_url,
      NEW.allowed_display, NEW.allowed_commercial, NEW.allowed_edit, NEW.allowed_ai_features,
      NEW.allowed_ai_training, NEW.allowed_redistribution, NEW.attribution_required,
      NEW.attribution_text, NEW.attribution_url, NEW.hotlink_only, NEW.starts_at,
      NEW.evidence_file_id, NEW.created_by_staff, NEW.created_at)
     IS DISTINCT FROM
     (OLD.source_id, OLD.licence_type, OLD.rights_holder, OLD.creator_name, OLD.original_source_url,
      OLD.allowed_display, OLD.allowed_commercial, OLD.allowed_edit, OLD.allowed_ai_features,
      OLD.allowed_ai_training, OLD.allowed_redistribution, OLD.attribution_required,
      OLD.attribution_text, OLD.attribution_url, OLD.hotlink_only, OLD.starts_at,
      OLD.evidence_file_id, OLD.created_by_staff, OLD.created_at) THEN
    RAISE EXCEPTION 'content_licences terms are immutable; create a new licence' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.expires_at IS NOT NULL AND (NEW.expires_at IS NULL OR NEW.expires_at > OLD.expires_at) THEN
    RAISE EXCEPTION 'content_licences.expires_at may only move earlier' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION catalogue_permissions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked catalogue permission is never changed';
  END IF;
  IF (NEW.source_id, NEW.granted_by_name, NEW.granted_by_role, NEW.granted_on, NEW.evidence_ref,
      NEW.evidence_file_id, NEW.allow_display, NEW.allow_download, NEW.allow_transform,
      NEW.allow_commercial, NEW.allow_ai_training, NEW.allow_server_fetch, NEW.allow_redistribution,
      NEW.attribution_text, NEW.expires_on, NEW.removal_terms, NEW.recorded_by_staff, NEW.created_at)
     IS DISTINCT FROM
     (OLD.source_id, OLD.granted_by_name, OLD.granted_by_role, OLD.granted_on, OLD.evidence_ref,
      OLD.evidence_file_id, OLD.allow_display, OLD.allow_download, OLD.allow_transform,
      OLD.allow_commercial, OLD.allow_ai_training, OLD.allow_server_fetch, OLD.allow_redistribution,
      OLD.attribution_text, OLD.expires_on, OLD.removal_terms, OLD.recorded_by_staff, OLD.created_at) THEN
    RAISE EXCEPTION 'a catalogue permission is never edited; record a new one and revoke the old';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE design_assets (
  id                 uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text                 NOT NULL,
  status             library_asset_status NOT NULL DEFAULT 'awaiting_permission',
  title              text                 NOT NULL,
  file_id            uuid                 NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  -- Set on a derived file only; the original is kept (files.source_file_id points the same way).
  original_file_id   uuid                 REFERENCES files(id) ON DELETE RESTRICT,
  source_id          uuid                 REFERENCES content_sources(id) ON DELETE RESTRICT,
  licence_id         uuid                 REFERENCES content_licences(id) ON DELETE RESTRICT,
  permission_id      uuid                 REFERENCES catalogue_source_permissions(id) ON DELETE RESTRICT,
  owner_kind         text                 NOT NULL,
  owner_id           uuid                 NOT NULL,
  variant_id         uuid                 REFERENCES catalogue_variants(id) ON DELETE RESTRICT,
  variant_slot       text,
  attribution_text   text,
  validation         text                 NOT NULL DEFAULT 'not_required',
  validation_reasons jsonb,
  polygon_count      integer,
  texture_count      smallint,
  max_texture_px     integer,
  bbox_width_mm      integer,
  bbox_depth_mm      integer,
  bbox_height_mm     integer,
  up_axis            text,
  validated_at       timestamptz,
  published_at       timestamptz,
  removed_at         timestamptz,
  created_by_staff   uuid                 REFERENCES staff(id) ON DELETE SET NULL,
  created_by_user    uuid                 REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz          NOT NULL DEFAULT now(),
  updated_at         timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT design_assets_kind_ck       CHECK (kind IN ('model', 'material', 'environment', 'plan_reference')),
  CONSTRAINT design_assets_title_ck      CHECK (char_length(title) BETWEEN 3 AND 120),
  CONSTRAINT design_assets_owner_ck      CHECK (owner_kind IN ('tatva', 'supplier', 'designer')),
  CONSTRAINT design_assets_one_right_ck  CHECK (licence_id IS NULL OR permission_id IS NULL),
  CONSTRAINT design_assets_licence_src_ck CHECK (licence_id IS NULL OR source_id IS NOT NULL),
  -- "No licence, no visibility": nothing passes awaiting_permission without a recorded right.
  CONSTRAINT design_assets_rights_ck     CHECK (status IN ('research_reference', 'awaiting_permission')
                                            OR licence_id IS NOT NULL OR permission_id IS NOT NULL),
  CONSTRAINT design_assets_slot_ck       CHECK ((variant_id IS NULL) = (variant_slot IS NULL)
                                            AND (variant_slot IS NULL OR (variant_slot IN ('model_glb', 'model_usdz', 'plan_symbol')
                                                 AND permission_id IS NOT NULL AND owner_kind = 'supplier'))),
  CONSTRAINT design_assets_attr_ck       CHECK (attribution_text IS NULL OR char_length(attribution_text) BETWEEN 1 AND 500),
  CONSTRAINT design_assets_validation_ck CHECK (validation IN ('not_required', 'pending', 'passed', 'rejected')
                                            AND (kind <> 'model' OR validation <> 'not_required')
                                            AND (validation <> 'rejected' OR jsonb_typeof(validation_reasons) = 'array')),
  -- Only a validated (or not validated by nature) asset is usable.
  CONSTRAINT design_assets_usable_ck     CHECK (status NOT IN ('approved', 'published')
                                            OR validation IN ('not_required', 'passed')),
  CONSTRAINT design_assets_bbox_ck       CHECK ((bbox_width_mm IS NULL AND bbox_depth_mm IS NULL AND bbox_height_mm IS NULL)
                                            OR (bbox_width_mm BETWEEN 0 AND 100000 AND bbox_depth_mm BETWEEN 0 AND 100000
                                                AND bbox_height_mm BETWEEN 0 AND 100000)),
  CONSTRAINT design_assets_counts_ck     CHECK ((polygon_count IS NULL OR polygon_count >= 0)
                                            AND (texture_count IS NULL OR texture_count >= 0)
                                            AND (max_texture_px IS NULL OR max_texture_px >= 0)),
  CONSTRAINT design_assets_axis_ck       CHECK (up_axis IS NULL OR up_axis = 'y'),
  CONSTRAINT design_assets_published_ck  CHECK (status <> 'published' OR published_at IS NOT NULL),
  CONSTRAINT design_assets_removed_ck    CHECK (status <> 'removed' OR removed_at IS NOT NULL)
);
CREATE TRIGGER design_assets_set_updated_at BEFORE UPDATE ON design_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX design_assets_kind_idx       ON design_assets (kind, status, updated_at DESC);
CREATE INDEX design_assets_file_idx       ON design_assets (file_id);
CREATE INDEX design_assets_licence_idx    ON design_assets (licence_id) WHERE licence_id IS NOT NULL;
CREATE INDEX design_assets_permission_idx ON design_assets (permission_id) WHERE permission_id IS NOT NULL;
CREATE INDEX design_assets_owner_idx      ON design_assets (owner_kind, owner_id);
-- One live upload per variant slot: a second one answers 409 SLOT_TAKEN until the first is
-- rejected, retired or replaced by staff.
CREATE UNIQUE INDEX design_assets_slot_uq ON design_assets (variant_id, variant_slot)
  WHERE variant_id IS NOT NULL AND status NOT IN ('rejected', 'removed', 'expired');

-- An approved or published design asset needs a right in force that allows display. A CHECK cannot
-- read the licence or permission row, so the rule is a trigger; the API answers 409 RIGHTS_REQUIRED.
CREATE FUNCTION design_assets_rights_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ok boolean := false;
BEGIN
  IF NEW.status NOT IN ('approved', 'published') THEN
    RETURN NEW;
  END IF;
  -- Judged when a row enters approved or published or its right changes, never on an unrelated
  -- update (an erasure clearing created_by_user) of a row whose right has since lapsed.
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status
     AND NEW.licence_id IS NOT DISTINCT FROM OLD.licence_id
     AND NEW.permission_id IS NOT DISTINCT FROM OLD.permission_id THEN
    RETURN NEW;
  END IF;
  IF NEW.licence_id IS NOT NULL THEN
    SELECT l.allowed_display AND NOT l.hotlink_only AND l.starts_at <= now()
           AND (l.expires_at IS NULL OR l.expires_at > now())
      INTO ok FROM content_licences l WHERE l.id = NEW.licence_id;
  ELSIF NEW.permission_id IS NOT NULL THEN
    SELECT p.allow_display AND p.revoked_at IS NULL
           AND p.granted_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
           AND (p.expires_on IS NULL OR p.expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
      INTO ok FROM catalogue_source_permissions p WHERE p.id = NEW.permission_id;
  END IF;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'RIGHTS_REQUIRED: a design asset is approved or published only under a right in force that allows display'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'design_assets_rights_required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER design_assets_rights_guard BEFORE INSERT OR UPDATE ON design_assets
  FOR EACH ROW EXECUTE FUNCTION design_assets_rights_guard();

-- The one rights answer. `current` is the right being in force (started, not ended, not revoked);
-- `display` is separate. A permission's dates are calendar days in India, as `permissionCurrent`.
-- Missing rights read false: permissions record no Tatva AI use, licences record no download.
CREATE VIEW asset_rights_v AS
WITH perm AS (
  SELECT p.id, p.source_id, p.allow_display, p.allow_download, p.allow_transform, p.allow_commercial,
         p.allow_redistribution, p.allow_ai_training, p.attribution_text,
         (p.revoked_at IS NULL AND p.granted_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
          AND (p.expires_on IS NULL OR p.expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)) AS in_force
    FROM catalogue_source_permissions p
), lic AS (
  SELECT l.id, l.allowed_display AND NOT l.hotlink_only AS display, l.allowed_commercial,
         l.allowed_edit, l.allowed_redistribution, l.allowed_ai_features, l.allowed_ai_training,
         l.attribution_text,
         (l.starts_at <= now() AND (l.expires_at IS NULL OR l.expires_at > now())) AS in_force
    FROM content_licences l
)
SELECT 'library_assets'::text AS store, 'library_image'::text AS asset_kind, la.id AS asset_id,
       la.file_id, 'tatva'::text AS owner_entity,
       CASE WHEN l.id IS NULL THEN NULL ELSE 'licence:' || l.id::text END AS rights_ref,
       coalesce(l.display, false) AS display, false AS download,
       coalesce(l.allowed_commercial, false) AS commercial,
       coalesce(l.allowed_edit, false) AS edit_or_transform,
       coalesce(l.allowed_redistribution, false) AS redistribution,
       coalesce(l.allowed_ai_features, false) AS ai_use,
       coalesce(l.allowed_ai_training, false) AS ai_training,
       l.attribution_text,
       (coalesce(l.in_force, false) AND (la.expires_at IS NULL OR la.expires_at > now())) AS current
  FROM library_assets la LEFT JOIN lic l ON l.id = la.licence_id
 WHERE la.file_id IS NOT NULL
UNION ALL
SELECT 'design_assets', da.kind, da.id, da.file_id, da.owner_kind || ':' || da.owner_id::text,
       CASE WHEN l.id IS NOT NULL THEN 'licence:' || l.id::text
            WHEN p.id IS NOT NULL THEN 'permission:' || p.id::text END,
       coalesce(l.display, p.allow_display, false),
       coalesce(p.allow_download, false),
       coalesce(l.allowed_commercial, p.allow_commercial, false),
       coalesce(l.allowed_edit, p.allow_transform, false),
       coalesce(l.allowed_redistribution, p.allow_redistribution, false),
       coalesce(l.allowed_ai_features, false),
       coalesce(l.allowed_ai_training, p.allow_ai_training, false),
       coalesce(da.attribution_text, l.attribution_text, p.attribution_text),
       coalesce(l.in_force, p.in_force, false)
  FROM design_assets da
  LEFT JOIN lic l ON l.id = da.licence_id
  LEFT JOIN perm p ON p.id = da.permission_id
UNION ALL
SELECT 'catalogue_product_images', 'catalogue_image', i.id, i.file_id, 'product:' || i.product_id::text,
       'permission:' || p.id::text, p.allow_display, p.allow_download, p.allow_commercial,
       p.allow_transform, p.allow_redistribution, false, p.allow_ai_training, p.attribution_text,
       p.in_force
  FROM catalogue_product_images i JOIN perm p ON p.id = i.permission_id
UNION ALL
SELECT 'catalogue_variant_assets', 'variant_' || va.kind, va.variant_id, va.file_id,
       'variant:' || va.variant_id::text, 'permission:' || p.id::text, p.allow_display,
       p.allow_download, p.allow_commercial, p.allow_transform, p.allow_redistribution, false,
       p.allow_ai_training, p.attribution_text, p.in_force
  FROM catalogue_variant_assets va JOIN perm p ON p.id = va.permission_id
UNION ALL
SELECT 'catalogue_finish_maps', 'finish_map', fm.finish_id, fm.file_id,
       'finish:' || fm.finish_id::text, 'licence:' || l.id::text, l.display, false,
       l.allowed_commercial, l.allowed_edit, l.allowed_redistribution, l.allowed_ai_features,
       l.allowed_ai_training, l.attribution_text, l.in_force
  FROM catalogue_finish_maps fm JOIN lic l ON l.id = fm.licence_id;

-- Grants. Members read design assets (no staff or rights-record columns beyond the reference) and
-- the rights view; staff write; the worker records validation and fills a variant slot on a pass.
GRANT SELECT (id, kind, status, title, file_id, original_file_id, licence_id, permission_id,
              owner_kind, owner_id, variant_id, variant_slot, attribution_text, validation,
              validation_reasons, polygon_count, texture_count, max_texture_px, bbox_width_mm,
              bbox_depth_mm, bbox_height_mm, up_axis, validated_at, published_at, created_at,
              updated_at, created_by_user)
  ON design_assets TO tatva_app;
GRANT INSERT (kind, status, title, file_id, permission_id, owner_kind, owner_id, variant_id,
              variant_slot, validation, created_by_user)
  ON design_assets TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON design_assets TO tatva_admin;
GRANT SELECT ON design_assets TO tatva_worker;
GRANT UPDATE (status, validation, validation_reasons, polygon_count, texture_count, max_texture_px,
              bbox_width_mm, bbox_depth_mm, bbox_height_mm, up_axis, validated_at, published_at,
              updated_at, created_by_user)
  ON design_assets TO tatva_worker;
GRANT SELECT, INSERT ON catalogue_variant_assets TO tatva_worker;
GRANT SELECT ON asset_rights_v TO tatva_app, tatva_ai, tatva_admin, tatva_worker;
