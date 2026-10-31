-- 0025 studio: Design Studio Phase 1 Discovery (TATVA-DOCS/28-DESIGN-STUDIO docs 01, 09 and 15; decisions
-- DS-01 to DS-08). Numbered 0025 because 0024 is held by the unmerged `ai-design-slice` branch (DS-06).
-- * A studio design is a curated card (title, summary, Studio category) over one source. Phase 1 publishes
--   only `idea` designs: a portfolio photo whose eligibility stays in the `ideas` view (0017, 0021); the
--   Studio reads join that view and never copy its rule (DS-03).
-- * `licensed`, `ai_concept` and `member_post` exist so the rights pipeline (doc 15) needs no enum change;
--   each needs a file and an attribution record, and an AI concept must carry its label in the row.
--   The Phase 1 reader refuses every kind except `idea`.
-- * A design never outlives its photo: ON DELETE CASCADE from portfolio_images (J-10 erasure deletes an
--   erased professional's projects and photos, so their designs go with them).
-- * `is_seed`: true only for staging seed designs (packages/db/src/sample-content/studio.ts); the app shows
--   them with the "Sample" tag (DS-07).
-- Expand-only: two enums, two tables, indexes, grants. Forward-only.

CREATE TYPE studio_source_kind   AS ENUM ('idea', 'licensed', 'ai_concept', 'member_post');
CREATE TYPE studio_design_status AS ENUM ('draft', 'published', 'hidden');

CREATE TABLE studio_categories (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        citext       NOT NULL UNIQUE,
  name        text         NOT NULL,
  descriptor  text,
  room_types  room_type[]  NOT NULL DEFAULT '{}',
  status      style_status NOT NULL DEFAULT 'draft',
  sort_order  integer      NOT NULL DEFAULT 0,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT studio_categories_slug_ck       CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT studio_categories_name_ck       CHECK (char_length(name) BETWEEN 2 AND 40),
  CONSTRAINT studio_categories_descriptor_ck CHECK (descriptor IS NULL OR char_length(descriptor) <= 200)
);
CREATE TRIGGER studio_categories_set_updated_at BEFORE UPDATE ON studio_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX studio_categories_status_idx ON studio_categories (status, sort_order);

CREATE TABLE studio_designs (
  id                 uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind        studio_source_kind   NOT NULL,
  portfolio_image_id uuid                 REFERENCES portfolio_images(id) ON DELETE CASCADE,
  file_id            uuid                 REFERENCES files(id) ON DELETE RESTRICT,
  category_id        uuid                 NOT NULL REFERENCES studio_categories(id) ON DELETE RESTRICT,
  title              text                 NOT NULL,
  summary            text,
  attribution        jsonb,                                 -- {creator, licence_id, source_ref, consent_ref, label}
  is_seed            boolean              NOT NULL DEFAULT false,
  status             studio_design_status NOT NULL DEFAULT 'draft',
  published_at       timestamptz,
  created_by_staff   uuid                 REFERENCES staff(id) ON DELETE SET NULL,
  search_text        text                 NOT NULL DEFAULT '',
  created_at         timestamptz          NOT NULL DEFAULT now(),
  updated_at         timestamptz          NOT NULL DEFAULT now(),
  CONSTRAINT studio_designs_title_ck       CHECK (char_length(title) BETWEEN 3 AND 80),
  CONSTRAINT studio_designs_summary_ck     CHECK (summary IS NULL OR char_length(summary) BETWEEN 1 AND 280),
  CONSTRAINT studio_designs_attribution_ck CHECK (attribution IS NULL OR jsonb_typeof(attribution) = 'object'),
  CONSTRAINT studio_designs_source_ck      CHECK (
      (source_kind = 'idea' AND portfolio_image_id IS NOT NULL AND file_id IS NULL)
   OR (source_kind <> 'idea' AND portfolio_image_id IS NULL AND file_id IS NOT NULL AND attribution IS NOT NULL)),
  CONSTRAINT studio_designs_ai_label_ck    CHECK (
      source_kind <> 'ai_concept' OR coalesce(attribution->>'label', '') = 'ai_concept'),
  CONSTRAINT studio_designs_published_ck   CHECK (status <> 'published' OR published_at IS NOT NULL)
);
CREATE TRIGGER studio_designs_set_updated_at BEFORE UPDATE ON studio_designs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- One design per photo.
CREATE UNIQUE INDEX studio_designs_image_uq ON studio_designs (portfolio_image_id) WHERE portfolio_image_id IS NOT NULL;
-- The feed keyset, whole and per category.
CREATE INDEX studio_designs_feed_idx     ON studio_designs (published_at DESC, id DESC) WHERE status = 'published';
CREATE INDEX studio_designs_category_idx ON studio_designs (category_id, published_at DESC, id DESC)
  WHERE status = 'published';
CREATE INDEX studio_designs_seed_idx     ON studio_designs (id) WHERE is_seed;

GRANT SELECT ON studio_categories, studio_designs TO tatva_app, tatva_worker, tatva_ai;
GRANT SELECT, INSERT, UPDATE, DELETE ON studio_categories, studio_designs TO tatva_admin;
