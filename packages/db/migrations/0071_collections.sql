-- 0071 collections data model and taxonomy (G-05, Track G; D-G-02 DECIDED "extend", options note in
-- docs/collections/G-05-RECORD.md section 1).
--
-- Named, curated collections and a browse taxonomy on top of the existing design and rights tables.
-- No image is copied and no parallel rights store is created:
-- * `taxonomy_nodes`: the browse tree (07 section 3.1). `kind` holds 07's family (rooms, modular,
--   surfaces, homes, styles, colours, materials, budget, guides) because the URL grammar needs it.
--   Bridges, all optional: `tag_id` (visual taxonomy, 0013), `style_id` (`styles`, 0017) and
--   `studio_category_id` (the coarse Studio groups, 0025, left unchanged). A retired node names its
--   `replacement_id` so the web can 301.
-- * `collection_spec_fields`: typed fields per node (07 section 8.2).
-- * `collections`: a named list (kind taxonomy, editorial, seasonal or smart), staff-owned.
-- * `collection_items`: exactly one of `studio_design_id` or `library_asset_id`. A trigger refuses
--   what may never be shown (see `collection_items_guard`). `spec` holds per-field values with a
--   state (`stated`, `staff`, `ai_read`).
-- * `collection_item_nodes`: the nodes (room, style, colour, material...) an item is filed under.
-- * `collection_items_visible`: the one read rule. A library item resolves to its asset's Studio
--   design, so `library_designs_eligible` (0031) and J-35's hiding apply with no new job code.
-- * `studio_search_text` v2: node titles, spec values, style and colour names join the design text.
--
-- Account deletion (worker J-10): these tables are staff-owned and hold no member data, so J-10 is
-- not involved (worker deletion-diff test lists them as excluded). `collections.cover_file_id` is
-- RESTRICT, and J-15 removes a file's bytes before its row, so the RESTRICT alone would leave a
-- cover with no image. The cover is therefore added to `ai_file_is_owned_by_project()`, the guard
-- J-15 checks first (G-05 task 4): a cover marked deleted is kept and its bytes are never removed.
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one in this order, losing only the rows added here:
--   DROP VIEW collection_items_visible;
--   DROP TABLE collection_item_nodes, collection_items, collections, collection_spec_fields,
--     taxonomy_nodes;
--   DROP FUNCTION collection_items_guard();
--   restore `ai_file_is_owned_by_project` as in 0067 (before dropping `collections`);
--   then restore `studio_search_text` as in 0028 and rebuild `studio_designs.search_text`.

CREATE TABLE taxonomy_nodes (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text        NOT NULL,
  slug               text        NOT NULL,
  parent_id          uuid        REFERENCES taxonomy_nodes(id) ON DELETE RESTRICT,
  title              text        NOT NULL,
  description        text,
  seo_title          text,
  seo_description    text,
  position           smallint    NOT NULL DEFAULT 0,
  status             text        NOT NULL DEFAULT 'draft',
  replacement_id     uuid        REFERENCES taxonomy_nodes(id) ON DELETE SET NULL,
  tag_id             uuid        REFERENCES tags(id) ON DELETE SET NULL,
  style_id           uuid        REFERENCES styles(id) ON DELETE SET NULL,
  studio_category_id uuid        REFERENCES studio_categories(id) ON DELETE SET NULL,
  -- Search words for a node with no tag (rooms and units are not `tags`), e.g. "mandir" for Pooja room.
  synonyms           text[]      NOT NULL DEFAULT '{}',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT taxonomy_nodes_kind_ck    CHECK (kind IN ('rooms', 'modular', 'surfaces', 'homes', 'styles',
                                                       'colours', 'materials', 'budget', 'guides')),
  CONSTRAINT taxonomy_nodes_slug_ck    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 60),
  CONSTRAINT taxonomy_nodes_title_ck   CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT taxonomy_nodes_text_ck    CHECK ((description IS NULL OR char_length(description) <= 400)
                                          AND (seo_title IS NULL OR char_length(seo_title) <= 60)
                                          AND (seo_description IS NULL OR char_length(seo_description) <= 160)),
  CONSTRAINT taxonomy_nodes_status_ck  CHECK (status IN ('draft', 'live', 'retired')),
  CONSTRAINT taxonomy_nodes_retired_ck CHECK (replacement_id IS NULL OR status = 'retired'),
  CONSTRAINT taxonomy_nodes_parent_ck  CHECK (parent_id IS NULL OR parent_id <> id),
  CONSTRAINT taxonomy_nodes_self_ck    CHECK (replacement_id IS NULL OR replacement_id <> id),
  CONSTRAINT taxonomy_nodes_synonyms_ck CHECK (cardinality(synonyms) <= 20)
);
CREATE TRIGGER taxonomy_nodes_set_updated_at BEFORE UPDATE ON taxonomy_nodes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- Slugs are unique within a family at the top level, and among siblings below it (07 section 3.1).
CREATE UNIQUE INDEX taxonomy_nodes_root_slug_uq  ON taxonomy_nodes (kind, slug) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX taxonomy_nodes_child_slug_uq ON taxonomy_nodes (parent_id, slug) WHERE parent_id IS NOT NULL;
CREATE INDEX taxonomy_nodes_parent_idx ON taxonomy_nodes (parent_id, position);
CREATE INDEX taxonomy_nodes_kind_idx   ON taxonomy_nodes (kind, status, position);

CREATE TABLE collection_spec_fields (
  id        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id   uuid        NOT NULL REFERENCES taxonomy_nodes(id) ON DELETE CASCADE,
  key       text        NOT NULL,
  label     text        NOT NULL,
  type      text        NOT NULL,
  options   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  position  smallint    NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT collection_spec_fields_key_ck     CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  CONSTRAINT collection_spec_fields_label_ck   CHECK (char_length(label) BETWEEN 1 AND 60),
  CONSTRAINT collection_spec_fields_type_ck    CHECK (type IN ('text', 'number_mm', 'enum', 'list',
                                                               'size', 'finish_ref', 'product_ref')),
  CONSTRAINT collection_spec_fields_options_ck CHECK (jsonb_typeof(options) = 'array'),
  CONSTRAINT collection_spec_fields_key_uq     UNIQUE (node_id, key)
);

CREATE TABLE collections (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text        NOT NULL,
  title               text        NOT NULL,
  dek                 text,
  kind                text        NOT NULL DEFAULT 'editorial',
  primary_node_id     uuid        REFERENCES taxonomy_nodes(id) ON DELETE SET NULL,
  cover_file_id       uuid        REFERENCES files(id) ON DELETE RESTRICT,
  rule                jsonb,
  status              text        NOT NULL DEFAULT 'draft',
  starts_at           timestamptz,
  ends_at             timestamptz,
  published_at        timestamptz,
  unpublished_at      timestamptz,
  created_by_staff_id uuid        NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT collections_slug_uq        UNIQUE (slug),
  CONSTRAINT collections_slug_ck        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  CONSTRAINT collections_title_ck       CHECK (char_length(title) BETWEEN 3 AND 80),
  CONSTRAINT collections_dek_ck         CHECK (dek IS NULL OR char_length(dek) BETWEEN 1 AND 280),
  CONSTRAINT collections_kind_ck        CHECK (kind IN ('taxonomy', 'editorial', 'seasonal', 'smart')),
  CONSTRAINT collections_rule_ck        CHECK ((kind = 'smart') = (rule IS NOT NULL)
                                           AND (rule IS NULL OR jsonb_typeof(rule) = 'object')),
  CONSTRAINT collections_status_ck      CHECK (status IN ('draft', 'scheduled', 'live', 'unpublished')),
  CONSTRAINT collections_published_ck   CHECK (status NOT IN ('live', 'scheduled') OR published_at IS NOT NULL),
  CONSTRAINT collections_unpublished_ck CHECK (status <> 'unpublished' OR unpublished_at IS NOT NULL),
  CONSTRAINT collections_window_ck      CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT collections_seasonal_ck    CHECK (kind <> 'seasonal' OR (starts_at IS NOT NULL AND ends_at IS NOT NULL))
);
CREATE TRIGGER collections_set_updated_at BEFORE UPDATE ON collections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX collections_status_idx ON collections (status, published_at DESC);
CREATE INDEX collections_node_idx   ON collections (primary_node_id) WHERE primary_node_id IS NOT NULL;
CREATE INDEX collections_title_trgm_idx ON collections USING gin (title gin_trgm_ops);

CREATE TABLE collection_items (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id     uuid        NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  studio_design_id  uuid        REFERENCES studio_designs(id) ON DELETE CASCADE,
  library_asset_id  uuid        REFERENCES library_assets(id) ON DELETE CASCADE,
  position          integer     NOT NULL,
  spec              jsonb       NOT NULL DEFAULT '{}'::jsonb,
  made_with_ai      boolean     NOT NULL DEFAULT false,
  pinned            boolean     NOT NULL DEFAULT false,
  added_by_staff_id uuid        NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT collection_items_source_ck   CHECK (num_nonnulls(studio_design_id, library_asset_id) = 1),
  CONSTRAINT collection_items_spec_ck     CHECK (jsonb_typeof(spec) = 'object'),
  CONSTRAINT collection_items_position_ck CHECK (position >= 0),
  CONSTRAINT collection_items_design_uq   UNIQUE (collection_id, studio_design_id),
  CONSTRAINT collection_items_asset_uq    UNIQUE (collection_id, library_asset_id)
);
CREATE TRIGGER collection_items_set_updated_at BEFORE UPDATE ON collection_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX collection_items_order_idx  ON collection_items (collection_id, position);
CREATE INDEX collection_items_design_idx ON collection_items (studio_design_id) WHERE studio_design_id IS NOT NULL;
CREATE INDEX collection_items_asset_idx  ON collection_items (library_asset_id) WHERE library_asset_id IS NOT NULL;

CREATE TABLE collection_item_nodes (
  item_id uuid NOT NULL REFERENCES collection_items(id) ON DELETE CASCADE,
  node_id uuid NOT NULL REFERENCES taxonomy_nodes(id) ON DELETE RESTRICT,
  PRIMARY KEY (item_id, node_id)
);
CREATE INDEX collection_item_nodes_node_idx ON collection_item_nodes (node_id, item_id);

-- The write-time rule (options note, answer d). Error messages are the API error codes.
CREATE FUNCTION collection_items_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  d_status  text;
  d_kind    text;
  a_status  text;
  a_kind    text;
  a_display boolean;
BEGIN
  -- Leave a row with no source or two sources to `collection_items_source_ck`.
  IF num_nonnulls(NEW.studio_design_id, NEW.library_asset_id) <> 1 THEN
    RETURN NEW;
  END IF;
  IF NEW.studio_design_id IS NOT NULL THEN
    SELECT status::text, source_kind::text INTO d_status, d_kind
      FROM studio_designs WHERE id = NEW.studio_design_id;
    IF d_status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'COLLECTION_ITEM_NOT_PUBLISHED' USING ERRCODE = 'check_violation';
    END IF;
    IF d_kind = 'member_post' THEN
      RAISE EXCEPTION 'COLLECTION_ITEM_NOT_ALLOWED' USING ERRCODE = 'check_violation';
    END IF;
    IF d_kind = 'licensed' THEN
      SELECT la.status::text, l.allowed_display INTO a_status, a_display
        FROM library_assets la JOIN content_licences l ON l.id = la.licence_id
       WHERE la.studio_design_id = NEW.studio_design_id;
      IF a_status IS DISTINCT FROM 'published' OR a_display IS NOT TRUE THEN
        RAISE EXCEPTION 'LICENCE_NOT_DISPLAYABLE' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF d_kind = 'ai_concept' AND NOT NEW.made_with_ai THEN
      RAISE EXCEPTION 'COLLECTION_ITEM_AI_LABEL' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT la.status::text, la.content_kind, l.allowed_display INTO a_status, a_kind, a_display
      FROM library_assets la LEFT JOIN content_licences l ON l.id = la.licence_id
     WHERE la.id = NEW.library_asset_id;
    IF a_status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'COLLECTION_ITEM_NOT_PUBLISHED' USING ERRCODE = 'check_violation';
    END IF;
    IF a_display IS NOT TRUE THEN
      RAISE EXCEPTION 'LICENCE_NOT_DISPLAYABLE' USING ERRCODE = 'check_violation';
    END IF;
    IF a_kind = 'ai_concept' AND NOT NEW.made_with_ai THEN
      RAISE EXCEPTION 'COLLECTION_ITEM_AI_LABEL' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER collection_items_guard BEFORE INSERT OR UPDATE OF studio_design_id, library_asset_id, made_with_ai
  ON collection_items FOR EACH ROW EXECUTE FUNCTION collection_items_guard();

-- The read rule: a live collection inside its dates, and an item whose design may be shown now.
-- Library items go through their asset's design and `library_designs_eligible`; ideas through
-- `ideas_eligible`; AI concepts need the label; member posts never appear.
CREATE VIEW collection_items_visible AS
SELECT ci.id AS item_id, ci.collection_id, ci.position, ci.pinned, ci.spec, ci.made_with_ai,
       ci.created_at AS added_at,
       d.id AS design_id, d.source_kind::text AS source_kind, d.title, d.summary, d.published_at,
       d.category_id, d.portfolio_image_id,
       coalesce(d.file_id, ie.file_id) AS file_id,
       lde.attribution_text, lde.channel::text AS channel, lde.licence_id,
       ie.professional_id
  FROM collection_items ci
  JOIN collections c ON c.id = ci.collection_id
  LEFT JOIN library_assets la ON la.id = ci.library_asset_id
  JOIN studio_designs d ON d.id = coalesce(ci.studio_design_id, la.studio_design_id)
  LEFT JOIN library_designs_eligible lde ON lde.design_id = d.id
  LEFT JOIN ideas_eligible ie ON ie.idea_id = d.portfolio_image_id
 WHERE c.status = 'live'
   AND (c.starts_at IS NULL OR c.starts_at <= now())
   AND (c.ends_at IS NULL OR c.ends_at > now())
   AND d.status = 'published'
   AND d.source_kind <> 'member_post'
   AND (d.source_kind <> 'licensed' OR lde.design_id IS NOT NULL)
   AND (d.source_kind <> 'idea' OR ie.idea_id IS NOT NULL)
   AND (d.source_kind <> 'ai_concept' OR ci.made_with_ai);

-- Search text v2 (07 section 11): the design's words, plus the node titles, style and colour names
-- and spec values of every collection item made from it. Same name and signature, so every caller
-- (studio admin, library, sample content) gets the richer text with no change.
CREATE OR REPLACE FUNCTION studio_search_text(p_design uuid) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT lower(concat_ws(' ', d.title, d.summary, c.name, pp.search_text,
    (SELECT string_agg(DISTINCT n.title || ' ' || array_to_string(n.synonyms, ' '), ' ')
       FROM collection_items ci
       LEFT JOIN library_assets la ON la.id = ci.library_asset_id
       JOIN collection_item_nodes cin ON cin.item_id = ci.id
       JOIN taxonomy_nodes n ON n.id = cin.node_id
      WHERE coalesce(ci.studio_design_id, la.studio_design_id) = d.id),
    (SELECT string_agg(DISTINCT v.value ->> 'value', ' ')
       FROM collection_items ci
       LEFT JOIN library_assets la ON la.id = ci.library_asset_id
       CROSS JOIN LATERAL jsonb_each(ci.spec) v
      WHERE coalesce(ci.studio_design_id, la.studio_design_id) = d.id
        AND jsonb_typeof(v.value) = 'object'
        AND v.value ->> 'state' IN ('stated', 'staff')),
    (SELECT string_agg(DISTINCT s.name, ' ')
       FROM portfolio_project_styles pps JOIN styles s ON s.id = pps.style_id
      WHERE pps.project_id = pp.id),
    (SELECT string_agg(DISTINCT t.name, ' ')
       FROM file_colour_families fcf JOIN tags t ON t.id = fcf.tag_id
      WHERE fcf.file_id = coalesce(d.file_id, pi.file_id))))
    FROM studio_designs d
    JOIN studio_categories c ON c.id = d.category_id
    LEFT JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
    LEFT JOIN portfolio_projects pp ON pp.id = pi.project_id
   WHERE d.id = p_design
$$;

UPDATE studio_designs SET search_text = coalesce(studio_search_text(id), '');

-- G-05 task 4: J-15's guard also keeps a collection cover (0067's body, plus one line).
CREATE OR REPLACE FUNCTION ai_file_is_owned_by_project(fid uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM room_photo_set_files WHERE file_id = fid)
      OR EXISTS (SELECT 1 FROM room_redesigns WHERE source_file_id = fid OR saved_file_id = fid)
      OR EXISTS (SELECT 1 FROM redesign_versions WHERE file_id = fid OR original_file_id = fid)
      OR EXISTS (SELECT 1 FROM design_projects WHERE source_file_id = fid)
      OR EXISTS (SELECT 1 FROM workspace_references WHERE file_id = fid)
      OR EXISTS (SELECT 1 FROM workspace_edits WHERE mask_file_id = fid)
      OR EXISTS (SELECT 1 FROM ai_run_outputs o
                  WHERE o.master_file_id = fid AND o.file_id IS NOT NULL
                    AND (EXISTS (SELECT 1 FROM redesign_versions v WHERE v.file_id = o.file_id)
                      OR EXISTS (SELECT 1 FROM room_redesigns r WHERE r.saved_file_id = o.file_id)))
      OR EXISTS (SELECT 1 FROM collections WHERE cover_file_id = fid)
$$;

GRANT SELECT ON taxonomy_nodes, collection_spec_fields, collections, collection_items,
  collection_item_nodes, collection_items_visible TO tatva_app, tatva_worker, tatva_ai;
GRANT SELECT, INSERT, UPDATE, DELETE ON taxonomy_nodes, collection_spec_fields, collections,
  collection_items, collection_item_nodes TO tatva_admin;
GRANT SELECT ON collection_items_visible TO tatva_admin;
