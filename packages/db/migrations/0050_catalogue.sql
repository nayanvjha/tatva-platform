-- 0050 product catalogue (BF-092 running DS-032, 32-AI-DESIGN-STUDIO IMPLEMENTATION-PROMPTS).
-- SD-06 DECIDED as option C (delegated, 16 Nov 2026): partner CSV under a written agreement plus
-- staff entry from a maker's published specification; demo templates for the rest. Staff data,
-- not member data: account deletion is unaffected, and a staff member's deletion sets
-- `created_by_staff` to null (as 0031). Forward-only and additive.
--
-- The room designer's 17 demo items and 15 demo materials are copied in as catalogue rows under the
-- `tatva-demo` maker with `size_provenance = 'demo_template'` and their demo ids kept
-- (`legacy_library_id`, finish `slug`), so every saved room's `catalog_id` and `material_id`
-- resolves to a catalogue row. `GET /design/library` is unchanged (it still reads the code arrays).
--
-- Prices are append-only and staff-only: before SD-12 no member route returns them (D-BF-0920).

CREATE TABLE catalogue_makers (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text        NOT NULL UNIQUE,
  name        text        NOT NULL,
  source_id   uuid        REFERENCES content_sources(id) ON DELETE RESTRICT,
  status      text        NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_makers_slug_ck   CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_makers_name_ck   CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT catalogue_makers_status_ck CHECK (status IN ('active', 'paused', 'ended'))
);
CREATE TRIGGER catalogue_makers_set_updated_at BEFORE UPDATE ON catalogue_makers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE catalogue_products (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  maker_id          uuid        NOT NULL REFERENCES catalogue_makers(id) ON DELETE RESTRICT,
  slug              text        NOT NULL,
  name              text        NOT NULL,
  category          text        NOT NULL,
  styles            text[]      NOT NULL DEFAULT '{}',
  status            text        NOT NULL DEFAULT 'active',
  created_by_staff  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_products_slug_uq   UNIQUE (maker_id, slug),
  CONSTRAINT catalogue_products_slug_ck   CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_products_name_ck   CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT catalogue_products_status_ck CHECK (status IN ('active', 'retired')),
  CONSTRAINT catalogue_products_styles_ck CHECK (cardinality(styles) <= 20),
  -- Kept equal to `CatalogueCategory` in @tatva/contracts (a test compares them).
  CONSTRAINT catalogue_products_category_ck CHECK (category IN (
    'bed', 'wardrobe', 'side_table', 'desk', 'chair', 'dresser', 'bench', 'sofa', 'coffee_table',
    'tv_unit', 'rug', 'other', 'cot', 'bookshelf', 'console_table', 'dining_set', 'cabinet',
    'kitchen_base', 'appliance', 'pooja_unit', 'shoe_rack', 'dining_table', 'dining_chair',
    'kitchen_wall', 'vanity'))
);
CREATE INDEX catalogue_products_category_idx ON catalogue_products (category, status);
-- DS-034 task 3: name search on products and makers (pg_trgm exists since 0001).
CREATE INDEX catalogue_products_name_trgm ON catalogue_products USING gin (lower(name) gin_trgm_ops);
CREATE INDEX catalogue_makers_name_trgm ON catalogue_makers USING gin (lower(name) gin_trgm_ops);
CREATE TRIGGER catalogue_products_set_updated_at BEFORE UPDATE ON catalogue_products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE catalogue_variants (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id         uuid        NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
  code               text        NOT NULL,
  label              text        NOT NULL,
  width_mm           integer     NOT NULL,
  depth_mm           integer     NOT NULL,
  height_mm          integer     NOT NULL,
  front_access       text        NOT NULL,
  size_provenance    text        NOT NULL,
  size_evidence_ref  text,
  legacy_library_id  text        UNIQUE,
  source_note        text,
  status             text        NOT NULL DEFAULT 'active',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_variants_code_uq     UNIQUE (product_id, code),
  CONSTRAINT catalogue_variants_code_ck     CHECK (char_length(code) BETWEEN 1 AND 60),
  CONSTRAINT catalogue_variants_label_ck    CHECK (char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT catalogue_variants_size_ck     CHECK (width_mm BETWEEN 10 AND 20000
                                                AND depth_mm BETWEEN 10 AND 20000
                                                AND height_mm BETWEEN 10 AND 20000),
  CONSTRAINT catalogue_variants_front_ck    CHECK (front_access IN ('none', 'hinged_doors', 'sliding_doors', 'drawers', 'seat')),
  CONSTRAINT catalogue_variants_prov_ck     CHECK (size_provenance IN ('demo_template', 'manufacturer_confirmed')),
  CONSTRAINT catalogue_variants_evidence_ck CHECK (size_provenance = 'demo_template' OR size_evidence_ref IS NOT NULL),
  CONSTRAINT catalogue_variants_status_ck   CHECK (status IN ('active', 'retired'))
);
CREATE INDEX catalogue_variants_product_idx ON catalogue_variants (product_id);
CREATE INDEX catalogue_variants_size_idx ON catalogue_variants (width_mm, depth_mm);
CREATE TRIGGER catalogue_variants_set_updated_at BEFORE UPDATE ON catalogue_variants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE catalogue_finishes (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text        NOT NULL UNIQUE,
  label        text        NOT NULL,
  family       text        NOT NULL,
  tone         text        NOT NULL,
  swatch_hex   text        NOT NULL,
  tag_slug     text,
  verification text        NOT NULL DEFAULT 'demo_template',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_finishes_slug_ck   CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  CONSTRAINT catalogue_finishes_label_ck  CHECK (char_length(label) BETWEEN 1 AND 80),
  CONSTRAINT catalogue_finishes_family_ck CHECK (family IN ('wood', 'laminate', 'veneer', 'stone', 'fabric', 'metal', 'paint', 'gypsum', 'tile')),
  CONSTRAINT catalogue_finishes_tone_ck   CHECK (tone IN ('light', 'medium', 'dark')),
  CONSTRAINT catalogue_finishes_hex_ck    CHECK (swatch_hex ~ '^#[0-9A-F]{6}$'),
  CONSTRAINT catalogue_finishes_verif_ck  CHECK (verification IN ('demo_template', 'manufacturer_confirmed'))
);
CREATE TRIGGER catalogue_finishes_set_updated_at BEFORE UPDATE ON catalogue_finishes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE catalogue_variant_finishes (
  variant_id  uuid    NOT NULL REFERENCES catalogue_variants(id) ON DELETE CASCADE,
  finish_id   uuid    NOT NULL REFERENCES catalogue_finishes(id) ON DELETE RESTRICT,
  is_default  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (variant_id, finish_id)
);
CREATE UNIQUE INDEX catalogue_variant_finishes_default_uq ON catalogue_variant_finishes (variant_id)
  WHERE is_default;

CREATE TABLE catalogue_import_runs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id        uuid        REFERENCES staff(id) ON DELETE SET NULL,
  kind            text        NOT NULL,
  dry_run         boolean     NOT NULL,
  content_sha256  text        NOT NULL,
  rows_total      integer     NOT NULL,
  rows_ok         integer     NOT NULL,
  rows_failed     integer     NOT NULL,
  errors          jsonb       NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_import_runs_kind_ck   CHECK (kind IN ('products', 'prices')),
  CONSTRAINT catalogue_import_runs_sha_ck    CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT catalogue_import_runs_counts_ck CHECK (rows_total >= 0 AND rows_ok >= 0 AND rows_failed >= 0),
  CONSTRAINT catalogue_import_runs_errors_ck CHECK (jsonb_typeof(errors) = 'array' AND jsonb_array_length(errors) <= 500)
);
CREATE INDEX catalogue_import_runs_created_idx ON catalogue_import_runs (created_at DESC, id DESC);

CREATE TABLE catalogue_prices (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id     uuid        NOT NULL REFERENCES catalogue_variants(id) ON DELETE CASCADE,
  amount_paise   bigint      NOT NULL,
  currency       text        NOT NULL DEFAULT 'INR',
  city           text        NOT NULL,
  -- Not in the future: checked in the service (a CHECK against now() is not immutable).
  observed_on    date        NOT NULL,
  source         text        NOT NULL,
  source_ref     text,
  price_type     text        NOT NULL,
  import_run_id  uuid        REFERENCES catalogue_import_runs(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_prices_amount_ck   CHECK (amount_paise > 0),
  CONSTRAINT catalogue_prices_currency_ck CHECK (currency = 'INR'),
  CONSTRAINT catalogue_prices_city_ck     CHECK (city ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_prices_source_ck   CHECK (char_length(source) BETWEEN 1 AND 120),
  CONSTRAINT catalogue_prices_type_ck     CHECK (price_type IN ('mrp', 'list', 'retailer_advertised'))
);
CREATE INDEX catalogue_prices_variant_idx ON catalogue_prices (variant_id, city, observed_on DESC);

CREATE TABLE catalogue_availability (
  variant_id  uuid        NOT NULL REFERENCES catalogue_variants(id) ON DELETE CASCADE,
  city        text        NOT NULL,
  status      text        NOT NULL,
  as_of       date        NOT NULL,
  source      text        NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (variant_id, city),
  CONSTRAINT catalogue_availability_city_ck   CHECK (city ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_availability_status_ck CHECK (status IN ('available', 'made_to_order', 'not_available')),
  CONSTRAINT catalogue_availability_source_ck CHECK (char_length(source) BETWEEN 1 AND 120)
);

-- Demo mapping (DS-032 task 5): the room designer's demo library as catalogue rows.
INSERT INTO catalogue_makers (slug, name, status) VALUES ('tatva-demo', 'Tatva demo template', 'active');

INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, tag_slug, verification) VALUES
  ('oak-natural', 'Natural oak', 'wood', 'light', '#C9A777', 'oak', 'demo_template'),
  ('ash-veneer', 'Ash veneer', 'veneer', 'light', '#D8C3A0', 'veneer', 'demo_template'),
  ('teak-honey', 'Honey teak', 'wood', 'medium', '#A8743F', 'teak', 'demo_template'),
  ('walnut-dark', 'Dark walnut', 'wood', 'dark', '#5B3A24', 'walnut', 'demo_template'),
  ('white-laminate', 'Matt white laminate', 'laminate', 'light', '#EEEAE2', 'laminate', 'demo_template'),
  ('linen-oat', 'Oat linen', 'fabric', 'light', '#D9CDB8', NULL, 'demo_template'),
  ('boucle-ivory', 'Ivory boucle', 'fabric', 'light', '#EFE8DA', NULL, 'demo_template'),
  ('wool-charcoal', 'Charcoal wool', 'fabric', 'dark', '#3E3D3A', NULL, 'demo_template'),
  ('cotton-olive', 'Olive cotton', 'fabric', 'medium', '#7A7A52', NULL, 'demo_template'),
  ('paint-ivory', 'Warm ivory paint', 'paint', 'light', '#F2ECDF', NULL, 'demo_template'),
  ('paint-olive', 'Restrained olive paint', 'paint', 'medium', '#8C8A6A', NULL, 'demo_template'),
  ('gypsum-white', 'White gypsum', 'gypsum', 'light', '#F6F4EF', NULL, 'demo_template'),
  ('marble-white', 'White marble', 'stone', 'light', '#E7E3DC', 'marble', 'demo_template'),
  ('tile-terracotta', 'Terracotta tile', 'tile', 'medium', '#B5643F', 'terracotta', 'demo_template'),
  ('brass-brushed', 'Brushed brass', 'metal', 'medium', '#B8955A', 'brass', 'demo_template');

INSERT INTO catalogue_products (maker_id, slug, name, category, styles) VALUES
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bed-queen-panel', 'Queen bed, low panel headboard', 'bed', ARRAY['japandi', 'minimal', 'warm-modern']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bed-king-upholstered', 'King bed, rounded upholstered headboard', 'bed', ARRAY['warm-modern', 'contemporary']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bed-queen-carved', 'Queen bed, carved headboard', 'bed', ARRAY['modern-indian']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bed-single-platform', 'Single platform bed', 'bed', ARRAY['minimal', 'japandi']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'wardrobe-hinged-3', 'Three-door hinged wardrobe', 'wardrobe', ARRAY['contemporary', 'warm-modern', 'modern-indian']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'wardrobe-sliding-2', 'Two-door sliding wardrobe', 'wardrobe', ARRAY['minimal', 'contemporary', 'japandi']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'side-table-round', 'Round side table', 'side_table', ARRAY['warm-modern', 'japandi', 'contemporary']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'side-table-cane', 'Cane-front side table', 'side_table', ARRAY['modern-indian', 'warm-modern']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'desk-slim', 'Slim writing desk', 'desk', ARRAY['minimal', 'japandi', 'contemporary']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'chair-desk', 'Desk chair', 'chair', ARRAY['minimal', 'contemporary', 'warm-modern', 'japandi']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'dresser-4-drawer', 'Four-drawer dresser', 'dresser', ARRAY['warm-modern', 'modern-indian', 'contemporary']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bench-3ft-rounded', 'Rounded wooden bench, 3 ft', 'bench', ARRAY['japandi', 'warm-modern', 'minimal']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'bench-4ft-rounded', 'Rounded wooden bench, 4 ft', 'bench', ARRAY['japandi', 'warm-modern', 'minimal']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'rug-wool', 'Flat-weave rug', 'rug', ARRAY['japandi', 'minimal', 'warm-modern', 'contemporary', 'modern-indian']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'sofa-3-seat', 'Three-seat sofa', 'sofa', ARRAY['warm-modern', 'contemporary']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'tv-unit-1800', 'Low TV unit, 1.8 m', 'tv_unit', ARRAY['warm-modern', 'contemporary', 'minimal']::text[]),
  ((SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'), 'coffee-table-round', 'Round coffee table', 'coffee_table', ARRAY['warm-modern', 'japandi', 'contemporary']::text[]);

INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm, front_access, size_provenance, legacy_library_id, source_note) VALUES
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bed-queen-panel'), 'demo', 'Queen bed, low panel headboard', 1620, 2100, 900, 'none', 'demo_template', 'bed-queen-panel', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bed-king-upholstered'), 'demo', 'King bed, rounded upholstered headboard', 1920, 2150, 1100, 'none', 'demo_template', 'bed-king-upholstered', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bed-queen-carved'), 'demo', 'Queen bed, carved headboard', 1650, 2120, 1200, 'none', 'demo_template', 'bed-queen-carved', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bed-single-platform'), 'demo', 'Single platform bed', 1000, 2000, 400, 'none', 'demo_template', 'bed-single-platform', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'wardrobe-hinged-3'), 'demo', 'Three-door hinged wardrobe', 1500, 600, 2100, 'hinged_doors', 'demo_template', 'wardrobe-hinged-3', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'wardrobe-sliding-2'), 'demo', 'Two-door sliding wardrobe', 1800, 650, 2400, 'sliding_doors', 'demo_template', 'wardrobe-sliding-2', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'side-table-round'), 'demo', 'Round side table', 450, 450, 550, 'none', 'demo_template', 'side-table-round', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'side-table-cane'), 'demo', 'Cane-front side table', 500, 400, 550, 'drawers', 'demo_template', 'side-table-cane', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'desk-slim'), 'demo', 'Slim writing desk', 1100, 550, 750, 'none', 'demo_template', 'desk-slim', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'chair-desk'), 'demo', 'Desk chair', 480, 520, 800, 'none', 'demo_template', 'chair-desk', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'dresser-4-drawer'), 'demo', 'Four-drawer dresser', 1000, 450, 800, 'drawers', 'demo_template', 'dresser-4-drawer', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bench-3ft-rounded'), 'demo', 'Rounded wooden bench, 3 ft', 914, 400, 450, 'none', 'demo_template', 'bench-3ft-rounded', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'bench-4ft-rounded'), 'demo', 'Rounded wooden bench, 4 ft', 1219, 400, 450, 'none', 'demo_template', 'bench-4ft-rounded', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'rug-wool'), 'demo', 'Flat-weave rug', 1700, 2400, 10, 'none', 'demo_template', 'rug-wool', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'sofa-3-seat'), 'demo', 'Three-seat sofa', 2100, 900, 800, 'seat', 'demo_template', 'sofa-3-seat', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'tv-unit-1800'), 'demo', 'Low TV unit, 1.8 m', 1800, 400, 500, 'drawers', 'demo_template', 'tv-unit-1800', 'Tatva demo template, not a product. Edit the size to match what you buy.'),
  ((SELECT p.id FROM catalogue_products p JOIN catalogue_makers mk ON mk.id = p.maker_id WHERE mk.slug = 'tatva-demo' AND p.slug = 'coffee-table-round'), 'demo', 'Round coffee table', 900, 900, 400, 'none', 'demo_template', 'coffee-table-round', 'Tatva demo template, not a product. Edit the size to match what you buy.');

INSERT INTO catalogue_variant_finishes (variant_id, finish_id, is_default)
SELECT v.id, f.id, x.is_default FROM (VALUES
  ('bed-queen-panel', 'oak-natural', true),
  ('bed-queen-panel', 'teak-honey', false),
  ('bed-queen-panel', 'walnut-dark', false),
  ('bed-queen-panel', 'white-laminate', false),
  ('bed-queen-panel', 'ash-veneer', false),
  ('bed-king-upholstered', 'linen-oat', false),
  ('bed-king-upholstered', 'boucle-ivory', true),
  ('bed-king-upholstered', 'wool-charcoal', false),
  ('bed-king-upholstered', 'cotton-olive', false),
  ('bed-queen-carved', 'oak-natural', false),
  ('bed-queen-carved', 'teak-honey', true),
  ('bed-queen-carved', 'walnut-dark', false),
  ('bed-queen-carved', 'white-laminate', false),
  ('bed-queen-carved', 'ash-veneer', false),
  ('bed-single-platform', 'oak-natural', false),
  ('bed-single-platform', 'teak-honey', false),
  ('bed-single-platform', 'walnut-dark', false),
  ('bed-single-platform', 'white-laminate', false),
  ('bed-single-platform', 'ash-veneer', true),
  ('wardrobe-hinged-3', 'oak-natural', false),
  ('wardrobe-hinged-3', 'teak-honey', false),
  ('wardrobe-hinged-3', 'walnut-dark', false),
  ('wardrobe-hinged-3', 'white-laminate', true),
  ('wardrobe-hinged-3', 'ash-veneer', false),
  ('wardrobe-sliding-2', 'oak-natural', true),
  ('wardrobe-sliding-2', 'teak-honey', false),
  ('wardrobe-sliding-2', 'walnut-dark', false),
  ('wardrobe-sliding-2', 'white-laminate', false),
  ('wardrobe-sliding-2', 'ash-veneer', false),
  ('side-table-round', 'oak-natural', true),
  ('side-table-round', 'teak-honey', false),
  ('side-table-round', 'walnut-dark', false),
  ('side-table-round', 'white-laminate', false),
  ('side-table-round', 'ash-veneer', false),
  ('side-table-cane', 'oak-natural', false),
  ('side-table-cane', 'teak-honey', true),
  ('side-table-cane', 'walnut-dark', false),
  ('side-table-cane', 'white-laminate', false),
  ('side-table-cane', 'ash-veneer', false),
  ('desk-slim', 'oak-natural', false),
  ('desk-slim', 'teak-honey', false),
  ('desk-slim', 'walnut-dark', false),
  ('desk-slim', 'white-laminate', false),
  ('desk-slim', 'ash-veneer', true),
  ('chair-desk', 'oak-natural', true),
  ('chair-desk', 'teak-honey', false),
  ('chair-desk', 'walnut-dark', false),
  ('chair-desk', 'white-laminate', false),
  ('chair-desk', 'ash-veneer', false),
  ('dresser-4-drawer', 'oak-natural', false),
  ('dresser-4-drawer', 'teak-honey', false),
  ('dresser-4-drawer', 'walnut-dark', true),
  ('dresser-4-drawer', 'white-laminate', false),
  ('dresser-4-drawer', 'ash-veneer', false),
  ('bench-3ft-rounded', 'oak-natural', true),
  ('bench-3ft-rounded', 'teak-honey', false),
  ('bench-3ft-rounded', 'walnut-dark', false),
  ('bench-3ft-rounded', 'white-laminate', false),
  ('bench-3ft-rounded', 'ash-veneer', false),
  ('bench-4ft-rounded', 'oak-natural', true),
  ('bench-4ft-rounded', 'teak-honey', false),
  ('bench-4ft-rounded', 'walnut-dark', false),
  ('bench-4ft-rounded', 'white-laminate', false),
  ('bench-4ft-rounded', 'ash-veneer', false),
  ('rug-wool', 'linen-oat', false),
  ('rug-wool', 'boucle-ivory', false),
  ('rug-wool', 'wool-charcoal', true),
  ('rug-wool', 'cotton-olive', false),
  ('sofa-3-seat', 'linen-oat', true),
  ('sofa-3-seat', 'boucle-ivory', false),
  ('sofa-3-seat', 'wool-charcoal', false),
  ('sofa-3-seat', 'cotton-olive', false),
  ('tv-unit-1800', 'oak-natural', true),
  ('tv-unit-1800', 'teak-honey', false),
  ('tv-unit-1800', 'walnut-dark', false),
  ('tv-unit-1800', 'white-laminate', false),
  ('tv-unit-1800', 'ash-veneer', false),
  ('coffee-table-round', 'oak-natural', true),
  ('coffee-table-round', 'teak-honey', false),
  ('coffee-table-round', 'walnut-dark', false),
  ('coffee-table-round', 'white-laminate', false),
  ('coffee-table-round', 'ash-veneer', false)
) AS x(legacy, finish, is_default)
  JOIN catalogue_variants v ON v.legacy_library_id = x.legacy
  JOIN catalogue_finishes f ON f.slug = x.finish;

-- Grants (as 0031): members read through `tatva_app`, which gets SELECT on the read lists only and
-- nothing on prices or import runs, so no member query can read a price even by mistake
-- (D-BF-0920). Staff writes run as `tatva_admin`. Prices are append-only: no UPDATE or DELETE
-- grant to anyone. The worker needs none.
GRANT SELECT ON catalogue_makers, catalogue_products, catalogue_variants, catalogue_finishes,
  catalogue_variant_finishes, catalogue_availability TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON catalogue_makers, catalogue_products, catalogue_variants,
  catalogue_finishes TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue_variant_finishes, catalogue_availability TO tatva_admin;
GRANT SELECT, INSERT ON catalogue_prices, catalogue_import_runs TO tatva_admin;
