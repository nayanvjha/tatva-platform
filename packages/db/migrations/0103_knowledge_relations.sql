-- 0103 Tatva design relations (IE-M4 table half, TATVA-INTELLIGENCE-ENGINE/15-IMPLEMENTATION-ROADMAP.md).
-- * `knowledge_relations`: typed relations between knowledge subjects, such as "oak pairs with cane"
--   or "japandi avoids high gloss". The object is either a known key (`object_kind`, `object_key`)
--   or free text (`object_text`), never both. `maps_to_*` gives the general room type of a
--   workspace room. Every row keeps its `source`, its knowledge type (a design recommendation or a
--   style preference, never a rule) and a one-sentence `explanation` in Tatva wording, the only form
--   in which a relation may reach a prompt.
-- * Review: `review_state` is `unreviewed` by default (every seed row). Only `approved` rows are read
--   into a prompt. An approved or rejected row names its staff reviewer and time.
-- * Use scope: `ai_retrieval` only for a source in Tatva's own platform lists (`packages/...`);
--   anything else, such as the Drive material library, is `internal_reference` and never enters a
--   prompt. A CHECK holds this.
-- * Prompt use is off by seed: `ai.workflows.context` field `relations` (absent means off).
-- Seed 103 copies the relations built from MATERIAL_CARDS and STYLE_SPECS.
-- Rollback: DROP TABLE knowledge_relations.

CREATE TABLE knowledge_relations (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind   text        NOT NULL,
  subject_key    text        NOT NULL,
  predicate      text        NOT NULL,
  object_kind    text,
  object_key     text,
  object_text    text,
  maps_to_kind   text,
  maps_to_key    text,
  knowledge_type text        NOT NULL,
  condition      text,
  explanation    text        NOT NULL,
  source         text        NOT NULL,
  source_kind    ai_rule_source_kind NOT NULL DEFAULT 'staff',
  use_scope      text        NOT NULL DEFAULT 'internal_reference',
  review_state   text        NOT NULL DEFAULT 'unreviewed',
  reviewed_by    uuid        REFERENCES staff(id) ON DELETE RESTRICT,
  reviewed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_relations_uq UNIQUE NULLS NOT DISTINCT
    (subject_kind, subject_key, predicate, object_kind, object_key, object_text),
  CONSTRAINT knowledge_relations_kind_ck CHECK (
    subject_kind IN ('material', 'style', 'workspace_room_type', 'room_type')
    AND (object_kind IS NULL OR object_kind IN ('material', 'style', 'workspace_room_type', 'room_type'))
    AND (maps_to_kind IS NULL OR maps_to_kind IN ('material', 'style', 'workspace_room_type', 'room_type'))),
  CONSTRAINT knowledge_relations_key_ck CHECK (
    subject_key ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND length(subject_key) <= 80
    AND (object_key IS NULL OR (object_key ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND length(object_key) <= 80))
    AND (maps_to_key IS NULL OR (maps_to_key ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND length(maps_to_key) <= 80))),
  CONSTRAINT knowledge_relations_predicate_ck CHECK (predicate IN ('pairs_with', 'avoid_when', 'used_for',
    'finish', 'local_look_alike', 'budget_band', 'suits_room', 'uses_material', 'avoids')),
  CONSTRAINT knowledge_relations_object_ck CHECK (
    ((object_kind IS NOT NULL AND object_key IS NOT NULL) AND object_text IS NULL)
    OR (object_kind IS NULL AND object_key IS NULL AND object_text IS NOT NULL
        AND length(object_text) BETWEEN 1 AND 300)),
  CONSTRAINT knowledge_relations_maps_to_ck CHECK ((maps_to_kind IS NULL) = (maps_to_key IS NULL)),
  CONSTRAINT knowledge_relations_type_ck CHECK (knowledge_type IN ('design_recommendation', 'style_preference')),
  CONSTRAINT knowledge_relations_text_ck CHECK (
    length(btrim(explanation)) BETWEEN 1 AND 400 AND length(source) BETWEEN 1 AND 200
    AND (condition IS NULL OR length(condition) BETWEEN 1 AND 300)),
  CONSTRAINT knowledge_relations_scope_ck CHECK (
    use_scope = 'internal_reference' OR (use_scope = 'ai_retrieval' AND source LIKE 'packages/%')),
  CONSTRAINT knowledge_relations_review_ck CHECK (
    review_state = 'unreviewed'
    OR (review_state IN ('approved', 'rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX knowledge_relations_subject_idx ON knowledge_relations (subject_kind, subject_key)
  WHERE review_state = 'approved' AND use_scope = 'ai_retrieval';
CREATE INDEX knowledge_relations_review_idx ON knowledge_relations (review_state);
CREATE TRIGGER knowledge_relations_set_updated_at BEFORE UPDATE ON knowledge_relations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE ON knowledge_relations TO tatva_app, tatva_admin;
GRANT SELECT ON knowledge_relations TO tatva_worker, tatva_ai;
