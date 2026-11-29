-- 0089 Tatva knowledge engine (AI3-04, TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md;
-- schema from TATVA-DOCS/42-TATVA-AI-2.0/03-DATASET-STRATEGY.md section 3).
-- * `knowledge_items`: structured, sourced design knowledge that AI workflows retrieve. One row per
--   (kind, key, region, version); region null means general. The body is Tatva wording only.
--   Review reuses the rulebook enums and order (ai_rule_status: draft, tested, approved, active,
--   retired; one step at a time in the API) and at most one active version per (kind, key, region).
--   A staff or AI row that reached approval names its reviewer; seed rows predate review.
-- * `tsv`: generated full-text vector (english) over title (weight A), body (B) and tags (C), with a
--   GIN index. `knowledge_tags_text` is an IMMUTABLE wrapper because array_to_string is only STABLE.
-- * pgvector is NOT added. Trigger: add it only when a retrieval eval shows full-text search misses
--   items it should find (catalogue or knowledge past that size).
-- Seed 094 copies the material cards, palette roles, style specs and their lighting approach from the
-- built packages as version 1, active, basis assumption.
-- Rollback: DROP TABLE knowledge_items; DROP FUNCTION knowledge_tags_text(text[]); DROP TYPE knowledge_kind.

CREATE TYPE knowledge_kind AS ENUM ('material', 'palette', 'style', 'lighting', 'ceiling', 'wall',
  'furniture_size', 'principle');

CREATE FUNCTION knowledge_tags_text(tags text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT coalesce(array_to_string(tags, ' '), '') $$;

CREATE TABLE knowledge_items (
  id           uuid                PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         knowledge_kind      NOT NULL,
  key          text                NOT NULL,
  region       text,
  version      integer             NOT NULL,
  title        text                NOT NULL,
  body         text                NOT NULL,
  value        jsonb               NOT NULL DEFAULT '{}'::jsonb,
  basis        ai_rule_basis       NOT NULL,
  source_id    text,
  tags         text[]              NOT NULL DEFAULT '{}',
  room_types   text[]              NOT NULL DEFAULT '{}',
  styles       text[]              NOT NULL DEFAULT '{}',
  materials    text[]              NOT NULL DEFAULT '{}',
  budget_band  text,
  status       ai_rule_status      NOT NULL DEFAULT 'draft',
  source_kind  ai_rule_source_kind NOT NULL DEFAULT 'staff',
  created_by   uuid                REFERENCES staff(id) ON DELETE SET NULL,
  reviewed_by  uuid                REFERENCES staff(id) ON DELETE RESTRICT,
  reviewed_at  timestamptz,
  created_at   timestamptz         NOT NULL DEFAULT now(),
  updated_at   timestamptz         NOT NULL DEFAULT now(),
  tsv          tsvector            GENERATED ALWAYS AS (
                 setweight(to_tsvector('english'::regconfig, title), 'A') ||
                 setweight(to_tsvector('english'::regconfig, body), 'B') ||
                 setweight(to_tsvector('english'::regconfig, knowledge_tags_text(tags)), 'C')) STORED,
  CONSTRAINT knowledge_items_key_uq UNIQUE NULLS NOT DISTINCT (kind, key, region, version),
  CONSTRAINT knowledge_items_key_ck CHECK (key ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND length(key) <= 80),
  CONSTRAINT knowledge_items_region_ck CHECK (region IS NULL OR region ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  CONSTRAINT knowledge_items_version_ck CHECK (version >= 1),
  CONSTRAINT knowledge_items_text_ck CHECK (length(title) BETWEEN 1 AND 120 AND length(body) BETWEEN 1 AND 1200),
  CONSTRAINT knowledge_items_value_ck CHECK (jsonb_typeof(value) = 'object'),
  CONSTRAINT knowledge_items_band_ck CHECK (budget_band IS NULL OR budget_band IN ('economy', 'mid', 'premium')),
  CONSTRAINT knowledge_items_arrays_ck CHECK (cardinality(tags) <= 24 AND cardinality(room_types) <= 24
    AND cardinality(styles) <= 24 AND cardinality(materials) <= 24),
  CONSTRAINT knowledge_items_reviewer_ck CHECK (
    source_kind = 'seed' OR status IN ('draft', 'tested', 'retired')
    OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX knowledge_items_one_active_uq ON knowledge_items (kind, key, region)
  NULLS NOT DISTINCT WHERE status = 'active';
CREATE INDEX knowledge_items_tsv_gin ON knowledge_items USING gin (tsv);
CREATE INDEX knowledge_items_kind_status_idx ON knowledge_items (kind, status);
CREATE TRIGGER knowledge_items_set_updated_at BEFORE UPDATE ON knowledge_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE ON knowledge_items TO tatva_app, tatva_admin;
GRANT SELECT ON knowledge_items TO tatva_worker;
GRANT SELECT, INSERT ON knowledge_items TO tatva_ai;
GRANT EXECUTE ON FUNCTION knowledge_tags_text(text[]) TO tatva_app, tatva_admin, tatva_worker, tatva_ai;
