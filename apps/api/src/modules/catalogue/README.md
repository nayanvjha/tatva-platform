# Catalogue module (DS-032, DS-033; BF-092)

The product catalogue for the Plan Studio. SD-06 is DECIDED as option C (partner CSV under a
written agreement plus staff entry from a maker's published specification; demo templates for
the rest) and SD-07 as option A (CC0 and Tatva-made textures), both delegated on 16 Nov 2026.

- Data: migration `0050_catalogue.sql` (makers, products, variants, finishes, variant finishes,
  prices, availability, import runs; the room designer's 17 demo items and 15 demo materials as
  `tatva-demo` rows) and `0051_catalogue_finish_maps.sql` (finish properties, texture maps, the
  plan's three own swatches). Settings in seed 044.
- No member answer carries a price, rate or currency before SD-12 (D-BF-0920). The member queries
  never select `catalogue_prices`, and `tatva_app` has no grant on it.
- `GET /design/library` is unchanged: it still serves the code arrays, byte for byte.

| Method and path (under `/api/v1`) | Access | Notes |
|---|---|---|
| `GET /catalogue/products` | app, sign-in optional, web session | 404 while `features.plan_catalogue` is off; filters `q`, `category`, `min_width_mm`, `max_width_mm`, `min_depth_mm`, `max_depth_mm`, `style`, `city`, `verified`, `sort`, `page`; no price band |
| `GET /catalogue/products/:id` | as above | availability by city with its date and source |
| `GET /catalogue/finishes` | as above | `surface`; `textured` and attribution, never the licence |
| `GET /admin/studio/catalogue/products` | staff, all roles | with prices (date, city, source, type) |
| `POST /admin/studio/catalogue/import` | staff `ops`, `super_admin`; `X-Action-Reason` | dry run or real; all or nothing; 413 `FILE_TOO_LARGE`; 422 `CATALOGUE_IMPORT_INVALID` |
| `GET /admin/studio/catalogue/imports` | staff, all roles | last 100 runs |
| `POST /admin/studio/catalogue/products/:id/retire`, `/restore` | staff `ops`, `super_admin`; reason | 409 when already in that state |
| `GET /admin/studio/catalogue/finishes` | staff, all roles | maps and licence state |
| `POST /admin/studio/catalogue/finishes`, `PATCH .../:id` | staff `ops`, `super_admin`; reason | 409 `FINISH_SLUG_TAKEN` |
| `POST /admin/studio/catalogue/finishes/:id/maps/:map`, `DELETE` | staff `ops`, `super_admin`; reason | attach a scanned library file under an existing licence; 409 `FINISH_MAP_LICENCE_REFUSED` |

EC-004 (TATVA-DOCS/36 Prompt 004; migration 0059, contracts 0.106.0) adds, under
`/admin/studio/catalogue`, all staff with `X-Action-Reason` on writes (Operations and Super admins
write, every role reads): `makers` (brands), `suppliers` (D-EC-06; `status: active` is the
verification), `sources` and `sources/:id/permissions` (D-EC-05 written permission, each use
separate; `permissions/:id/revoke`), `POST products` (lands in review), `GET/PATCH products/:id`
(correct with `expected_version`), `products/:id/approve` (needs a permission on file),
`/reject`, `/merge`, `/images`, `variants/:id/prices`, `PUT variants/:id/availability/:city`.
Members see a product only when approved, from an active source with a permission in force (or
Tatva's own) and an active supplier (`catalogue-rules.ts`). Every change is a numbered history
entry (`catalogue_product_events`) and one audit row.

Import rules: `manufacturer_confirmed` needs a size evidence reference and an active maker
agreement (`SIZE_EVIDENCE_MISSING`); prices need city, date and source (`PRICE_SOURCE_MISSING`);
no future dates; sizes 10 to 20,000 mm; text cells starting with `=`, `+`, `-` or `@` are refused
(`FORMULA`); the demo maker cannot be imported. The server never fetches a URL found in a cell.

EC-005 (TATVA-DOCS/36 Prompt 005; migration 0060, contracts 0.107.0) adds catalogue ingestion under
`/admin/studio/catalogue` (Operations and Super admins write with `X-Action-Reason`; every role
reads): `POST ingest/preview` (columns, first rows, suggested mapping), `POST ingest/sheet` (CSV or
Excel as base64; 413 `FILE_TOO_LARGE`, 422 `CATALOGUE_INGEST_FILE`), `POST ingest/feed` (under the
source's `fetch_base_url`), `GET ingest`, `GET ingest/:id` (rows and photos), `POST
ingest/:id/retry`, `POST ingest/:id/cancel`, `GET rights`, `POST permissions/:id/remove-images`.
Starts answer 409 `CATALOGUE_INGEST_NOT_PERMITTED` (`details.reason`) without a permission in force,
for Tatva's own source, or for a feed without the `allow_server_fetch` use or outside the fetch
address. The work runs in the worker as J-40 (`apps/worker/src/catalogue/ingest.ts`): products land
in review with `supplier_stated` sizes and field provenance; photos are fetched only under the
permission and the source's hourly limit. The API itself never fetches anything.

EC-006 (TATVA-DOCS/36 Prompt 006; migration 0061, contracts 0.108.0) adds homeowner browse and
search, sign-in optional, web session accepted, 120 reads a minute per address, 404 while the
`catalogue` flag is off: `GET /catalogue/categories` (counts, `text_search`, `visual_search:
not_set_up`), `GET /catalogue/browse` (filters `category`, `brand`, `material`, `colour`, `style`,
width and depth range, `in_city`, `verified_only`; sort `relevance`, `name`, `newest`, `width`;
facets; `q` needs `product_search`) and `GET /catalogue/items/:id` (gallery under a permission in
force with its credit line, sizes, availability, the supplier's public fields, similar and related
rails). `catalogue-browse.service.ts`. Demo templates never appear; no price (D-EC-0601). Products
gain `materials` and `colours` tags from fixed lists (staff create and correct).

EC-010 (TATVA-DOCS/36 Prompt 010; migration 0062, contracts 0.109.0) adds three reads on
`CatalogueBrowseService` for the AI module (the only other module that queries the catalogue):
`matchForDesign` (products per category for a room redesign: the member rule plus a photo under a
permission in force, width as a hard limit, style, colour and material as stated reasons),
`cardsForDesign` (visible cards by id) and `referencePhotos` (the first photo per product whose
permission also allows changes, D-EC-1002). The routes are `GET /rooms/redesigns/shortlist` and
`GET /rooms/redesigns/{runId}/products` in the AI module (`redesign-products.service.ts`).

EC-019 (TATVA-DOCS/36 Prompt 019; contracts 0.115.0, D-EC-1902) adds `listedCards` for the boards
module: listed products by id, photo or not, and an empty answer (never a throw) while `catalogue`
is off, so a board keeps its saved products and shows them as no longer available. Boards save a
product as a `board_items` row of kind `product` (the `product_id` column and its unique index
exist since 0015) and read them through `GET /boards/{id}/products`, never inside `BoardDetail`.
