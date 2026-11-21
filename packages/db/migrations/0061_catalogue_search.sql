-- 0061 catalogue search (EC-006, TATVA-DOCS/36 Prompt 006). Builds on 0050 (products), 0059
-- (review, sources) and 0060 (ingestion). Homeowners browse and search approved products only; the
-- visibility rule stays in the API (`memberVisible`, EC-004). No price reaches a member (D-BF-0920,
-- D-EC-0601): nothing here touches `catalogue_prices` or its grants.
--
-- What this adds:
-- * `catalogue_products.materials` and `catalogue_products.colours`: search tags from fixed lists
--   (D-EC-0603), kept equal to `CatalogueMaterial` and `CatalogueColour` in @tatva/contracts (a
--   test compares them). Staff set them; an untagged product is never guessed into a filter. Empty
--   for every existing row.
-- * A full-text index over the product name and description (English stemming, so "beds" finds
--   "bed"), next to the 0050 trigram indexes on product and maker names that catch typing slips.
-- * GIN indexes on the three tag arrays for the filters.
--
-- No new table and no new grant: `tatva_app` already has SELECT on `catalogue_products` (0050), so
-- members read the new columns through the same rule as the rest of the row.
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one, losing only the tags:
--   DROP INDEX catalogue_products_fts, catalogue_products_styles_gin,
--     catalogue_products_materials_gin, catalogue_products_colours_gin;
--   ALTER TABLE catalogue_products DROP COLUMN materials, DROP COLUMN colours;

ALTER TABLE catalogue_products
  ADD COLUMN materials text[] NOT NULL DEFAULT '{}',
  ADD COLUMN colours   text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT catalogue_products_materials_ck CHECK (
    cardinality(materials) <= 12 AND materials <@ ARRAY[
      'solid_wood', 'engineered_wood', 'plywood', 'mdf', 'laminate', 'veneer', 'cane_rattan',
      'bamboo', 'metal', 'glass', 'marble', 'stone', 'ceramic', 'fabric', 'leather',
      'faux_leather', 'jute', 'cotton', 'wool', 'plastic']::text[]),
  ADD CONSTRAINT catalogue_products_colours_ck CHECK (
    cardinality(colours) <= 12 AND colours <@ ARRAY[
      'white', 'off_white', 'cream', 'beige', 'grey', 'black', 'brown', 'natural_wood', 'walnut',
      'teak', 'red', 'orange', 'yellow', 'green', 'olive', 'blue', 'navy', 'pink', 'gold',
      'silver', 'multicolour']::text[]);

CREATE INDEX catalogue_products_fts ON catalogue_products
  USING gin (to_tsvector('english'::regconfig, name || ' ' || coalesce(description, '')));
CREATE INDEX catalogue_products_styles_gin    ON catalogue_products USING gin (styles);
CREATE INDEX catalogue_products_materials_gin ON catalogue_products USING gin (materials);
CREATE INDEX catalogue_products_colours_gin   ON catalogue_products USING gin (colours);
