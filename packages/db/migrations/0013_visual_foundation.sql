-- 0013 visual foundation: phase MB-2 (roadmap AF), TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/03 section 8.1,
-- DDL from 21-AI-MOODBOARD-PLAN/08 Part A.1 to A.3.
-- Every stored image gains a derivation link, a source kind, a rights slot, a thumbhash placeholder and a 64-bit
-- perceptual hash; dominant colours live in file_features; the controlled tag vocabulary (21/04 section 5) gets
-- its tables. Additive only: new enum values, nullable or defaulted columns, new tables.
-- The CHECK that uses the new 'ai_output' value is in 0014: the migrator runs each file in one transaction and
-- PostgreSQL cannot use an enum value inside the transaction that added it (D-MB2-01).

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'board_photo';
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'ai_input';
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'ai_output';

ALTER TABLE files
  ADD COLUMN source_file_id   uuid REFERENCES files(id) ON DELETE SET NULL,
  ADD COLUMN derivation       text,
  ADD COLUMN source_kind      text   NOT NULL DEFAULT 'user_upload',
  ADD COLUMN rights           jsonb,
  ADD COLUMN placeholder_hash text,
  ADD COLUMN phash            bigint,
  ADD CONSTRAINT files_derivation_ck  CHECK (derivation IS NULL OR derivation IN ('crop', 'ai_output', 'board_export', 'tile')),
  ADD CONSTRAINT files_source_kind_ck CHECK (source_kind IN ('user_upload', 'ai_output', 'licensed', 'tatva_owned')),
  ADD CONSTRAINT files_rights_ck      CHECK (source_kind NOT IN ('licensed', 'tatva_owned') OR rights IS NOT NULL),
  ADD CONSTRAINT files_derived_ck     CHECK (derivation IS NULL OR derivation = 'board_export' OR derivation = 'tile'
                                             OR source_file_id IS NOT NULL);

CREATE INDEX files_source_idx ON files (source_file_id) WHERE source_file_id IS NOT NULL;
CREATE INDEX files_phash_idx  ON files (phash)          WHERE phash IS NOT NULL;

-- 21/04 section 3.4: where a file came from never changes after it is written.
CREATE FUNCTION files_source_kind_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_kind IS DISTINCT FROM OLD.source_kind THEN
    RAISE EXCEPTION 'files.source_kind is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER files_source_kind_immutable BEFORE UPDATE OF source_kind ON files
  FOR EACH ROW EXECUTE FUNCTION files_source_kind_immutable();

-- ADR-OSS-08: the AI worker's group role. Created here because the AF grants need it; login roles join it
-- through ensureLoginRoles (roles.ts). Postgres grants are table-level, so the application restricts tatva_ai
-- writes to purpose = 'ai_output' rows (recorded in D-MB2-02; the grants suite asserts the table half).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_ai') THEN CREATE ROLE tatva_ai NOLOGIN; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON files TO tatva_ai;

CREATE TABLE file_features (
  file_id               uuid        PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  dominant_colours      jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- [{hex, weight, role}] up to 6
  palette_version       smallint    NOT NULL DEFAULT 1,
  tag_suggestions       jsonb,                                      -- raw model output, never shown (MB-8)
  tagger_model          text,
  tagger_prompt_version text,
  tagged_at             timestamptz,
  computed_at           timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT file_features_colours_ck CHECK (jsonb_typeof(dominant_colours) = 'array'
                                             AND jsonb_array_length(dominant_colours) <= 6)
);
CREATE TRIGGER file_features_set_updated_at BEFORE UPDATE ON file_features FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT ON file_features TO tatva_app, tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON file_features TO tatva_worker, tatva_ai;

CREATE TABLE taxonomy_versions (
  version       integer     PRIMARY KEY,
  published_at  timestamptz NOT NULL DEFAULT now(),
  published_by  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  changelog     text        NOT NULL
);

CREATE TYPE tag_kind   AS ENUM ('material', 'colour_family', 'furniture', 'lighting', 'feature', 'theme');
CREATE TYPE tag_status AS ENUM ('draft', 'active', 'inactive');
CREATE TYPE tag_source AS ENUM ('professional', 'staff', 'confirmed', 'model_suggested');

CREATE TABLE tags (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           tag_kind    NOT NULL,
  slug           citext      NOT NULL,
  name           text        NOT NULL,
  status         tag_status  NOT NULL DEFAULT 'active',
  sort_order     integer     NOT NULL DEFAULT 0,
  meta           jsonb       NOT NULL DEFAULT '{}'::jsonb,      -- colour_family: {lab_centroid, hex_examples}
  replacement_id uuid        REFERENCES tags(id) ON DELETE SET NULL,
  introduced_in  integer     NOT NULL REFERENCES taxonomy_versions(version),
  retired_in     integer     REFERENCES taxonomy_versions(version),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tags_slug_uq  UNIQUE (kind, slug),
  CONSTRAINT tags_slug_ck  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT tags_name_ck  CHECK (char_length(name) BETWEEN 2 AND 40)
);
CREATE TRIGGER tags_set_updated_at BEFORE UPDATE ON tags FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX tags_name_trgm_idx ON tags USING gin (name gin_trgm_ops);

CREATE TABLE tag_synonyms (
  tag_id   uuid   NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  term     citext NOT NULL,
  PRIMARY KEY (term),
  CONSTRAINT tag_synonyms_term_ck CHECK (char_length(term) BETWEEN 2 AND 40)
);

CREATE TABLE file_tags (
  file_id     uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag_id      uuid        NOT NULL REFERENCES tags(id)  ON DELETE RESTRICT,
  source      tag_source  NOT NULL,
  confidence  real,                                             -- model_suggested only, 0..1
  created_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  staff_id    uuid        REFERENCES staff(id) ON DELETE SET NULL,
  reason      text,                                             -- required when source = staff
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, tag_id),
  CONSTRAINT file_tags_conf_ck   CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  CONSTRAINT file_tags_staff_ck  CHECK (source <> 'staff' OR (staff_id IS NOT NULL AND reason IS NOT NULL))
);
CREATE INDEX file_tags_tag_visible_idx ON file_tags (tag_id, file_id) WHERE source <> 'model_suggested';

GRANT SELECT ON taxonomy_versions, tags, tag_synonyms TO tatva_app, tatva_worker, tatva_ai;
GRANT SELECT, INSERT, UPDATE ON taxonomy_versions, tags, tag_synonyms TO tatva_admin;
GRANT SELECT, INSERT, DELETE ON file_tags TO tatva_app;            -- professional's own files only, checked in service
GRANT SELECT, INSERT, UPDATE, DELETE ON file_tags TO tatva_admin;  -- staff removal with reason (OD-11)
GRANT SELECT, INSERT ON file_tags TO tatva_worker, tatva_ai;       -- model_suggested rows only, checked in service
