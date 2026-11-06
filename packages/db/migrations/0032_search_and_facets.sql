-- Track C Part 4 (TC-4b): search aids and facets (D-TC-59, D-TC-67, D-TC-69). Expand-only: two new
-- tables and their grants; no existing table, view or index changes.

-- search_chip_pairs: chips searched together, rebuilt by J-37 from search_chips_used events. Chip keys
-- only (kind:slug from the dictionary); never text. Area chips are left out on purpose (places never
-- appear in popular or related rows, D-TC-66, D-TC-67).
CREATE TABLE search_chip_pairs (
  chip_a        text        NOT NULL,
  chip_b        text        NOT NULL,
  count         integer     NOT NULL,
  window_start  date        NOT NULL,
  computed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chip_a, chip_b),
  CONSTRAINT search_chip_pairs_order_ck CHECK (chip_a < chip_b),
  CONSTRAINT search_chip_pairs_key_ck CHECK (
    chip_a ~ '^(room|style|trade|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]+([_-][a-z0-9]+)*$'
    AND chip_b ~ '^(room|style|trade|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]+([_-][a-z0-9]+)*$'
    AND char_length(chip_a) <= 60 AND char_length(chip_b) <= 60),
  CONSTRAINT search_chip_pairs_count_ck CHECK (count > 0)
);
-- Related lookups read by either side.
CREATE INDEX search_chip_pairs_b_idx ON search_chip_pairs (chip_b, count DESC);
CREATE INDEX search_chip_pairs_a_idx ON search_chip_pairs (chip_a, count DESC);

-- file_colour_families: colour families measured from file_features.dominant_colours by J-38 (D-TC-69).
-- A derived facet, labelled "Measured from the photo"; never a tag and never written by a person. J-38
-- writes colour family tag ids only (a CHECK cannot read tags.kind).
CREATE TABLE file_colour_families (
  file_id      uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag_id       uuid        NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  share        real        NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, tag_id),
  CONSTRAINT file_colour_families_share_ck CHECK (share > 0 AND share <= 1)
);
CREATE INDEX file_colour_families_tag_idx ON file_colour_families (tag_id, file_id);

GRANT SELECT ON search_chip_pairs, file_colour_families TO tatva_app, tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON search_chip_pairs, file_colour_families TO tatva_worker;
