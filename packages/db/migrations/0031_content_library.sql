-- 0031 content library: Track C Part 3 (TC-3), COMMUNITY_DATABASE_SCHEMA.md 3.6 with D-TC-38 to D-TC-41,
-- D-TC-47 and D-TC-52. Expand-only, forward-only. Never edits 0006, 0013, 0018, 0025 or 0028.

CREATE TYPE library_asset_status AS ENUM (
  'research_reference', 'awaiting_permission', 'permission_granted', 'licensed', 'uploaded',
  'metadata_pending', 'under_review', 'approved', 'published', 'rejected', 'expired',
  'takedown_requested', 'removed');
CREATE TYPE content_channel AS ENUM (
  'licensed_provider', 'professional', 'manufacturer', 'member', 'ai_generated', 'creator_direct',
  'tatva_editorial');

CREATE TABLE content_sources (
  id               uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  channel          content_channel NOT NULL,
  name             text            NOT NULL,
  agreement_ref    text,
  professional_id  uuid            REFERENCES professionals(id) ON DELETE SET NULL,
  status           text            NOT NULL DEFAULT 'active',
  notes            text,
  created_by_staff uuid            REFERENCES staff(id) ON DELETE SET NULL,
  created_at       timestamptz     NOT NULL DEFAULT now(),
  updated_at       timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT content_sources_status_ck    CHECK (status IN ('active', 'paused', 'ended')),
  CONSTRAINT content_sources_name_ck      CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT content_sources_never_ck     CHECK (lower(name) !~ '(pinterest|instagram|houzz)'),
  CONSTRAINT content_sources_agreement_ck CHECK (agreement_ref IS NULL OR char_length(agreement_ref) <= 200),
  CONSTRAINT content_sources_notes_ck     CHECK (notes IS NULL OR char_length(notes) <= 2000)
);
CREATE TRIGGER content_sources_set_updated_at BEFORE UPDATE ON content_sources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE content_licences (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id            uuid        NOT NULL REFERENCES content_sources(id) ON DELETE RESTRICT,
  licence_type         text        NOT NULL,
  rights_holder        text        NOT NULL,
  creator_name         text,
  original_source_url  text,
  allowed_display      boolean     NOT NULL DEFAULT true,
  allowed_commercial   boolean     NOT NULL,
  allowed_edit         boolean     NOT NULL,
  allowed_ai_features  boolean     NOT NULL DEFAULT false,
  allowed_ai_training  boolean     NOT NULL DEFAULT false,
  attribution_required boolean     NOT NULL,
  attribution_text     text,
  attribution_url      text,
  hotlink_only         boolean     NOT NULL DEFAULT false,
  starts_at            timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz,
  review_due_at        timestamptz NOT NULL,
  takedown_contact     text,
  evidence_file_id     uuid        REFERENCES files(id) ON DELETE RESTRICT,
  -- RESTRICT, as evidence_file_id: the guard below would refuse a SET NULL cascade (TC3.1 record).
  created_by_staff     uuid        REFERENCES staff(id) ON DELETE RESTRICT,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_licences_type_ck CHECK (licence_type IN (
    'pixabay', 'pexels', 'unsplash', 'cc-by-4.0', 'cc-by-sa-4.0', 'cc0', 'pdm', 'tatva-commission',
    'tatva-assignment', 'written-licence', 'contributor-agreement', 'manufacturer-agreement',
    'creator-agreement')),
  CONSTRAINT content_licences_holder_ck      CHECK (char_length(rights_holder) BETWEEN 2 AND 200),
  CONSTRAINT content_licences_creator_ck     CHECK (creator_name IS NULL OR char_length(creator_name) BETWEEN 1 AND 200),
  CONSTRAINT content_licences_url_ck         CHECK (original_source_url IS NULL OR (original_source_url ~ '^https?://' AND char_length(original_source_url) <= 2000)),
  CONSTRAINT content_licences_never_ck       CHECK (coalesce(original_source_url, '') !~* '(pinterest\.|instagram\.com|houzz\.)'),
  CONSTRAINT content_licences_attr_url_ck    CHECK (attribution_url IS NULL OR (attribution_url ~ '^https://' AND char_length(attribution_url) <= 2000)),
  CONSTRAINT content_licences_attribution_ck CHECK (attribution_text IS NULL OR char_length(attribution_text) BETWEEN 1 AND 500),
  CONSTRAINT content_licences_required_ck    CHECK (NOT attribution_required OR attribution_text IS NOT NULL),
  CONSTRAINT content_licences_window_ck      CHECK (expires_at IS NULL OR expires_at > starts_at),
  CONSTRAINT content_licences_takedown_ck    CHECK (takedown_contact IS NULL OR char_length(takedown_contact) <= 200)
);
CREATE INDEX content_licences_source_idx ON content_licences (source_id);
CREATE INDEX content_licences_expiry_idx ON content_licences (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX content_licences_review_idx ON content_licences (review_due_at);

-- D-TC-41: the rights terms never change. Only expires_at may move earlier (never later, never cleared),
-- review_due_at may move (staff re-verify), takedown_contact may be edited. New terms are a new row.
CREATE FUNCTION content_licences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'content_licences rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.source_id, NEW.licence_type, NEW.rights_holder, NEW.creator_name, NEW.original_source_url,
      NEW.allowed_display, NEW.allowed_commercial, NEW.allowed_edit, NEW.allowed_ai_features,
      NEW.allowed_ai_training, NEW.attribution_required, NEW.attribution_text, NEW.attribution_url,
      NEW.hotlink_only, NEW.starts_at, NEW.evidence_file_id, NEW.created_by_staff, NEW.created_at)
     IS DISTINCT FROM
     (OLD.source_id, OLD.licence_type, OLD.rights_holder, OLD.creator_name, OLD.original_source_url,
      OLD.allowed_display, OLD.allowed_commercial, OLD.allowed_edit, OLD.allowed_ai_features,
      OLD.allowed_ai_training, OLD.attribution_required, OLD.attribution_text, OLD.attribution_url,
      OLD.hotlink_only, OLD.starts_at, OLD.evidence_file_id, OLD.created_by_staff, OLD.created_at) THEN
    RAISE EXCEPTION 'content_licences terms are immutable; create a new licence' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.expires_at IS NOT NULL AND (NEW.expires_at IS NULL OR NEW.expires_at > OLD.expires_at) THEN
    RAISE EXCEPTION 'content_licences.expires_at may only move earlier' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER content_licences_guard BEFORE UPDATE OR DELETE ON content_licences
  FOR EACH ROW EXECUTE FUNCTION content_licences_guard();
CREATE TRIGGER content_licences_set_updated_at BEFORE UPDATE ON content_licences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE library_assets (
  id                uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  status            library_asset_status NOT NULL DEFAULT 'research_reference',
  source_id         uuid                 REFERENCES content_sources(id) ON DELETE RESTRICT,
  licence_id        uuid                 REFERENCES content_licences(id) ON DELETE RESTRICT,
  file_id           uuid                 REFERENCES files(id) ON DELETE RESTRICT,
  reference_url     text,                -- research only; stored as text, never fetched (D-TC-57)
  original_creator  text,
  provider_asset_id text,
  title             text,
  summary           text,
  room_type         room_type,
  category_id       uuid                 REFERENCES studio_categories(id) ON DELETE RESTRICT,
  research_notes    text,
  trend_label       text,
  content_kind      text                 NOT NULL DEFAULT 'editorial',
  product           jsonb,
  quality           jsonb,               -- width, height, bytes, duplicate_of
  checklist         jsonb,               -- the approve checklist (D-TC-44)
  studio_design_id  uuid                 REFERENCES studio_designs(id) ON DELETE SET NULL,
  approved_by_staff uuid                 REFERENCES staff(id) ON DELETE SET NULL,
  published_at      timestamptz,
  expires_at        timestamptz,
  removed_at        timestamptz,
  created_by_staff  uuid                 REFERENCES staff(id) ON DELETE SET NULL,
  created_at        timestamptz          NOT NULL DEFAULT now(),
  updated_at        timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT library_assets_title_ck     CHECK (title IS NULL OR char_length(title) BETWEEN 3 AND 80),
  CONSTRAINT library_assets_summary_ck   CHECK (summary IS NULL OR char_length(summary) BETWEEN 1 AND 280),
  CONSTRAINT library_assets_kind_ck      CHECK (content_kind IN ('editorial', 'product_photo', 'designer_concept', 'ai_concept')),
  CONSTRAINT library_assets_ref_ck       CHECK (reference_url IS NULL OR (reference_url ~ '^https?://' AND char_length(reference_url) <= 2000)),
  CONSTRAINT library_assets_text_ck      CHECK ((research_notes IS NULL OR char_length(research_notes) <= 2000)
                                            AND (trend_label IS NULL OR char_length(trend_label) <= 60)
                                            AND (original_creator IS NULL OR char_length(original_creator) <= 200)
                                            AND (provider_asset_id IS NULL OR char_length(provider_asset_id) <= 200)),
  CONSTRAINT library_assets_json_ck      CHECK ((product IS NULL OR jsonb_typeof(product) = 'object')
                                            AND (quality IS NULL OR jsonb_typeof(quality) = 'object')
                                            AND (checklist IS NULL OR jsonb_typeof(checklist) = 'object')),
  CONSTRAINT library_assets_source_ck    CHECK (status = 'research_reference' OR source_id IS NOT NULL),
  CONSTRAINT library_assets_licence_ck   CHECK (status IN ('research_reference', 'awaiting_permission') OR licence_id IS NOT NULL),
  CONSTRAINT library_assets_file_ck      CHECK (status IN ('research_reference', 'awaiting_permission', 'permission_granted', 'licensed') OR file_id IS NOT NULL),
  CONSTRAINT library_assets_research_ck  CHECK (status <> 'research_reference' OR file_id IS NULL),
  CONSTRAINT library_assets_approved_ck  CHECK (status NOT IN ('approved', 'published') OR checklist IS NOT NULL),
  CONSTRAINT library_assets_published_ck CHECK (status <> 'published' OR (published_at IS NOT NULL AND studio_design_id IS NOT NULL
                                            AND title IS NOT NULL AND category_id IS NOT NULL)),
  CONSTRAINT library_assets_removed_ck   CHECK (status <> 'removed' OR removed_at IS NOT NULL)
);
CREATE TRIGGER library_assets_set_updated_at BEFORE UPDATE ON library_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX library_assets_status_idx ON library_assets (status, updated_at DESC);
CREATE INDEX library_assets_expiry_idx ON library_assets (expires_at) WHERE expires_at IS NOT NULL AND status = 'published';
CREATE INDEX library_assets_licence_idx ON library_assets (licence_id);
CREATE UNIQUE INDEX library_assets_provider_uq ON library_assets (source_id, provider_asset_id) WHERE provider_asset_id IS NOT NULL;
CREATE UNIQUE INDEX library_assets_file_uq     ON library_assets (file_id) WHERE file_id IS NOT NULL;
CREATE UNIQUE INDEX library_assets_design_uq   ON library_assets (studio_design_id) WHERE studio_design_id IS NOT NULL;

CREATE TABLE library_asset_events (
  id          bigserial            PRIMARY KEY,
  asset_id    uuid                 NOT NULL REFERENCES library_assets(id) ON DELETE RESTRICT,
  from_status library_asset_status,
  to_status   library_asset_status NOT NULL,
  actor_type  text                 NOT NULL,
  staff_id    uuid                 REFERENCES staff(id) ON DELETE SET NULL,
  reason      text                 NOT NULL,
  details     jsonb,               -- the checklist or the missing list; never free text from members
  created_at  timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT library_asset_events_actor_ck  CHECK (actor_type IN ('staff', 'system')),
  CONSTRAINT library_asset_events_staff_ck  CHECK (actor_type <> 'staff' OR staff_id IS NOT NULL),
  CONSTRAINT library_asset_events_reason_ck CHECK (char_length(reason) BETWEEN 1 AND 500),
  CONSTRAINT library_asset_events_json_ck   CHECK (details IS NULL OR jsonb_typeof(details) = 'object')
);
CREATE INDEX library_asset_events_asset_idx ON library_asset_events (asset_id, id);

-- D-TC-47: the one rule for a library design a member may see. The external switch is read here so the
-- rule cannot be applied without it; Tatva-owned editorial needs only the Studio switch (checked by the API).
CREATE VIEW library_designs_eligible AS
SELECT d.id AS design_id, d.title, d.summary, d.is_seed, d.published_at, d.category_id,
       la.id AS asset_id, la.room_type, la.content_kind, la.original_creator,
       s.channel, s.name AS source_name,
       l.id AS licence_id, l.attribution_text, l.attribution_url, l.attribution_required,
       f.id AS file_id, f.source_kind AS file_source_kind
  FROM studio_designs d
  JOIN library_assets  la ON la.studio_design_id = d.id AND la.status = 'published'
  JOIN content_licences l ON l.id = la.licence_id
  JOIN content_sources  s ON s.id = la.source_id
  JOIN files            f ON f.id = d.file_id
 WHERE d.status = 'published' AND d.source_kind = 'licensed' AND d.published_at IS NOT NULL
   AND (la.expires_at IS NULL OR la.expires_at > now())
   AND l.starts_at <= now() AND (l.expires_at IS NULL OR l.expires_at > now())
   AND l.allowed_display AND l.allowed_commercial AND NOT l.hotlink_only
   AND l.attribution_text IS NOT NULL
   AND f.deleted_at IS NULL AND f.scan_status = 'clean' AND f.moderation_status = 'approved'
   AND f.purpose = 'library_asset'
   AND (f.source_kind = 'tatva_owned'
        OR coalesce((SELECT (value ->> 'enabled')::boolean FROM settings
                      WHERE key = 'features.licensed_content'), false));

-- D-TC-52: the owner of every library file. Suspended (cannot sign in), unassignable number outside the
-- sample range, fixed id (LIBRARY_HOLDER_USER_ID in packages/db).
INSERT INTO users (id, phone, name, status, suspended_at, suspension_reason_code)
VALUES ('7a7e11b0-0000-4000-8000-000000000001', '+910000099999', 'Tatva library', 'suspended', now(), 'other')
ON CONFLICT (id) DO NOTHING;

GRANT SELECT ON content_sources, content_licences, library_assets, library_designs_eligible
  TO tatva_app, tatva_ai;
GRANT SELECT, INSERT, UPDATE ON content_sources, content_licences, library_assets TO tatva_admin;
-- Append-only: no role may UPDATE or DELETE an event.
GRANT SELECT, INSERT ON library_asset_events TO tatva_admin, tatva_worker;
GRANT SELECT ON library_designs_eligible TO tatva_admin;
GRANT USAGE ON SEQUENCE library_asset_events_id_seq TO tatva_admin, tatva_worker;
GRANT SELECT ON content_sources, content_licences, library_designs_eligible TO tatva_worker;
GRANT SELECT, INSERT, UPDATE ON library_assets TO tatva_worker;
GRANT UPDATE (status, updated_at) ON studio_designs TO tatva_worker;
