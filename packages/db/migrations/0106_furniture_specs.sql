-- 0106 Furniture specs (AI3-09 furniture and material intelligence,
-- TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md; table from 42/03 section 3).
--
-- * `ai_capability` gains `furniture_spec`: Tatva AI reads a member's words about one piece of
--   furniture and proposes values. A value added with ALTER TYPE ... ADD VALUE cannot be used in the
--   transaction that adds it, so nothing in this file uses it (seed 106 does).
-- * `furniture_specs`: one furniture design in a workspace project (North Star P1: it hangs from the
--   project). What each column holds:
--   - `dims`: the numeric values (millimetres, degrees, seats), each with its origin: `specified`
--     (the member gave it) or `proposed` (Tatva AI suggested it inside a Tatva range rule).
--   - `construction`: the word values (material grade, joint types, intended load), member only.
--   - `materials`: parts and the ids of their source rows (an active knowledge item or a
--     manufacturer-confirmed catalogue finish), never copied text.
--   - `structure` and `structure_record_id`: only from a test or calculation record (AI3-10's
--     validation records, which do not exist yet), so `structure` must be null without a record.
--     No foreign key until that table exists.
--   - `licence_id`: 42/03 asks for a licence on every spec. Which content licence covers a member's
--     own design is not decided, so it is nullable here; a catalogue product's spec must carry one.
--   - `brief`: the member's words after the personal-data strip, kept so the spec can be reread.
--   - `run_id`: the Tatva AI run that proposed it.
--   - `version`: goes up by one on every member edit (the API checks it, so an old screen cannot
--     overwrite a newer edit).
--   The missing list, the range findings and the status are computed on read by code, never stored.
-- Personal data: the member's words. Account erasure deletes the rows (worker J-10); they cascade
-- with the project and the user.
--
-- Additive only. Rollback: DROP TABLE furniture_specs (the enum value stays; Postgres cannot drop
-- one, and nothing uses it while the capability switch is off).

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'furniture_spec';

CREATE TABLE furniture_specs (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id             uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id           uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  catalogue_product_id uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL,
  category             text        NOT NULL,
  title                text        NOT NULL,
  brief                text        NOT NULL DEFAULT '',
  dims                 jsonb       NOT NULL DEFAULT '[]'::jsonb,
  materials            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  construction         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  structure            jsonb,
  structure_record_id  uuid,
  drawings             uuid[]      NOT NULL DEFAULT '{}',
  version              integer     NOT NULL DEFAULT 1,
  licence_id           uuid        REFERENCES content_licences(id) ON DELETE RESTRICT,
  run_id               uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  CONSTRAINT furniture_specs_category_ck CHECK (category IN ('chair', 'sofa', 'dining_table', 'bed', 'wardrobe')),
  CONSTRAINT furniture_specs_title_ck CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT furniture_specs_brief_ck CHECK (char_length(brief) <= 600),
  CONSTRAINT furniture_specs_json_ck CHECK (
    jsonb_typeof(dims) = 'array' AND jsonb_typeof(materials) = 'array'
    AND jsonb_typeof(construction) = 'array'),
  CONSTRAINT furniture_specs_version_ck CHECK (version >= 1),
  -- Structure only from a test or calculation record (42/03): never a model's guess.
  CONSTRAINT furniture_specs_structure_ck CHECK (structure IS NULL OR structure_record_id IS NOT NULL),
  -- A catalogue product's spec carries the product's licence.
  CONSTRAINT furniture_specs_licence_ck CHECK (catalogue_product_id IS NULL OR licence_id IS NOT NULL)
);
CREATE INDEX furniture_specs_project_idx
  ON furniture_specs (project_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX furniture_specs_owner_idx ON furniture_specs (owner_id);
CREATE TRIGGER furniture_specs_set_updated_at BEFORE UPDATE ON furniture_specs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The API creates, reads, edits and removes (sets deleted_at); the worker erases; staff read.
GRANT SELECT, INSERT, UPDATE ON furniture_specs TO tatva_app;
GRANT SELECT, DELETE ON furniture_specs TO tatva_worker;
GRANT SELECT ON furniture_specs TO tatva_admin;
