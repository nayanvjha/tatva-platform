-- 0051 finish properties and texture maps (BF-092 running DS-033). SD-07 DECIDED as option A
-- (delegated, 16 Nov 2026): CC0 textures (ambientCG, Poly Haven) downloaded by hand by staff and
-- Tatva-made swatches; no texture file is in any seed or fixture (nothing was downloaded). Staff
-- data, not member data: account deletion is unaffected. Forward-only and additive.

ALTER TABLE catalogue_finishes
  ADD COLUMN surfaces       text[]  NOT NULL DEFAULT '{furniture}',
  ADD COLUMN tile_width_mm  integer,
  ADD COLUMN tile_height_mm integer,
  ADD COLUMN roughness      real,
  ADD COLUMN metalness      real,
  ADD COLUMN sheen          text,
  ADD COLUMN finish_note    text;

ALTER TABLE catalogue_finishes
  ADD CONSTRAINT catalogue_finishes_surfaces_ck CHECK (cardinality(surfaces) BETWEEN 1 AND 4
    AND surfaces <@ ARRAY['floor', 'wall', 'ceiling', 'furniture']::text[]),
  ADD CONSTRAINT catalogue_finishes_tile_ck CHECK ((tile_width_mm IS NULL AND tile_height_mm IS NULL)
    OR (tile_width_mm BETWEEN 10 AND 5000 AND tile_height_mm BETWEEN 10 AND 5000)),
  ADD CONSTRAINT catalogue_finishes_rough_ck CHECK (roughness IS NULL OR roughness BETWEEN 0 AND 1),
  ADD CONSTRAINT catalogue_finishes_metal_ck CHECK (metalness IS NULL OR metalness BETWEEN 0 AND 1),
  ADD CONSTRAINT catalogue_finishes_sheen_ck CHECK (sheen IS NULL OR sheen IN ('matt', 'satin', 'gloss')),
  ADD CONSTRAINT catalogue_finishes_note_ck  CHECK (finish_note IS NULL OR char_length(finish_note) <= 80);

-- DS-033 task 6: the plan's own swatches that are not in the room designer's list, as demo finishes,
-- and the surfaces of every demo finish (floor for tiles, stone and wood floors; wall for paints and
-- gypsum; ceiling for gypsum and paints; furniture for woods, veneers, laminates, fabrics and metal).
INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, verification, surfaces) VALUES
  ('tile-vitrified-ivory', 'Ivory vitrified tile', 'tile', 'light', '#E9E1D2', 'demo_template', '{floor}'),
  ('kota-stone', 'Kota stone', 'stone', 'medium', '#8E9383', 'demo_template', '{floor}'),
  ('paint-terracotta', 'Terracotta lime wash', 'paint', 'medium', '#C98B6B', 'demo_template', '{wall,ceiling}');

UPDATE catalogue_finishes SET surfaces = '{floor}' WHERE slug IN ('marble-white', 'tile-terracotta');
UPDATE catalogue_finishes SET surfaces = '{floor,furniture}' WHERE slug = 'oak-natural';
UPDATE catalogue_finishes SET surfaces = '{wall,ceiling}' WHERE slug IN ('paint-ivory', 'paint-olive', 'gypsum-white');

-- DS-033 task 3 (D-DS-308): maps are their own list, not `library_assets` rows: the library's
-- thirteen-status graph and feed publishing do not fit a texture map.
CREATE TABLE catalogue_finish_maps (
  finish_id     uuid        NOT NULL REFERENCES catalogue_finishes(id) ON DELETE CASCADE,
  map           text        NOT NULL,
  file_id       uuid        NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  licence_id    uuid        NOT NULL REFERENCES content_licences(id) ON DELETE RESTRICT,
  width_px      integer     NOT NULL,
  height_px     integer     NOT NULL,
  colour_space  text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (finish_id, map),
  CONSTRAINT catalogue_finish_maps_map_ck    CHECK (map IN ('base_colour', 'normal', 'roughness', 'ambient_occlusion', 'displacement')),
  CONSTRAINT catalogue_finish_maps_space_ck  CHECK (colour_space IN ('srgb', 'linear')
    AND (colour_space = 'srgb') = (map = 'base_colour')),
  CONSTRAINT catalogue_finish_maps_px_ck     CHECK (width_px BETWEEN 256 AND 2048 AND height_px BETWEEN 128 AND 2048)
);
-- Takedown by licence.
CREATE INDEX catalogue_finish_maps_licence_idx ON catalogue_finish_maps (licence_id);

GRANT SELECT ON catalogue_finish_maps TO tatva_app;
GRANT SELECT, INSERT, DELETE ON catalogue_finish_maps TO tatva_admin;
