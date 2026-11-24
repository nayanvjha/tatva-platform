# 07 Collections engine

Written 24 Nov 2026 for Track G. Planning only: no code changed. Built by G-05 (data model and taxonomy), G-06 (admin, ingestion, moderation), G-07 (web discovery), G-08 (phone), G-09 (launch content). Reference study: `docs/reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md`. Livspace counts quoted there are Livspace's own displayed figures, not ours.

## 1. Decision and stop point (D-G-02)

**Default:** extend, do not fork. Add `taxonomy_nodes`, `collections`, `collection_items` and a spec-field schema; reuse `library_assets`, `content_licences`, `content_sources`, `files`, `file_tags`, `styles`, `file_colour_families`, `studio_designs` and the moderation and removal machinery. G-05 is a **stop-and-explain point**: inspect the live tables first, write a short options note, then write the migration.

Why: licensing checks and moderation are already enforced in the database (`content_licences_guard`, `content_sources_never_ck` which rejects sources named pinterest, instagram or houzz, `library_assets` status workflow, `removal_requests`, `removed_fingerprints`). A parallel image store would duplicate rights logic.

## 2. What exists

| Piece | Where | Use in Collections |
|---|---|---|
| Ideas feed, search, trending, related, recently viewed | `apps/api/src/modules/ideas`, `idea_views`, `ideas_feed_order` (J-23) | Source of view counts; Ideas stays the personal feed |
| Studio catalogue of designs, facets, search | `apps/api/src/modules/studio`, `studio_categories`, `studio_designs` (`search_text` via `studio_search_text`), J-37 popular searches | Item source and search field |
| Licensed library | `library_assets`, `library_asset_events`, `content_sources`, `content_licences` (`allowed_display`, `allowed_commercial`, `allowed_edit`, `allowed_ai_features`, `allowed_ai_training`, `attribution`, `expires_at`); J-34, J-35, J-36 | Rights for every item |
| Visual taxonomy | `taxonomy_versions`, `tags` (kind, slug, replacement), `tag_synonyms`, `file_tags` (source, confidence), `styles`, `file_features` (dominant colours), `file_colour_families` (J-38) | Facets for style, colour, material |
| Professional work | `portfolio_projects`, `portfolio_images` (pairs, crops), `portfolio_project_styles` | Item source with consent |
| Catalogue | `catalogue_products`, variants with `size_provenance`, finishes | Product links on detail pages |
| Search | `pg_trgm` extension, trigram indexes | Text search |
| Console | `/studio`, `/studio/library`, `/ideas` moderation, `/removal-requests`, `/images` | Base for G-06 screens |

Missing: named, curated collections; a family taxonomy covering Livspace's 28 categories; spec blocks per family; filters by style, colour and material on curated pages; collection SEO pages.

## 3. Taxonomy

### 3.1 Families and nodes

`taxonomy_nodes` (proposed): `id`, `family`, `slug`, `parent_id`, `label`, `description`, `status` (`draft`, `live`, `retired`), `replacement_id`, `sort_order`, `seo_title`, `seo_description`, `spec_schema_id`, `tag_id` (link to the existing `tags` row where one exists). Slugs are unique within a family; a retired node 301s to its replacement.

| Family | Nodes at launch (G-05 seeds; G-09 fills) | Livspace coverage |
|---|---|---|
| Rooms | Kitchen, Master bedroom, Living room, Dining room, Bathroom, Study room, Home office, Kids bedroom, Guest bedroom, Balcony, Space saving | All 11 Livspace Rooms members |
| Modular spaces | Wardrobe, TV unit, Pooja room, Foyer, Crockery unit, Home bar | All 6 |
| Surfaces | Wallpaper, False ceiling, Wall paint, Wall decor, Flooring, Tile, Window, Door, Staircase, Kitchen sink | All 10 |
| Homes | By BHK: 1RK, 1BHK, 2BHK, 3BHK, 4BHK and above. By type: Apartment, Independent house, Villa, Duplex, Builder floor | Livspace has 1, 2 and 3BHK only; 4BHK and types are Tatva additions |
| Styles | Contemporary, Modern, Indian traditional, Modern Indian, Minimalist, Scandinavian, Japandi, Mid-century modern, Transitional, Classic, Industrial, Rustic, Boho, Eclectic, Art deco, Coastal, Biophilic, Luxe (curated subset of the 36 style words Livspace uses, all mapped to the existing `styles` table) | Livspace has no style listing pages |
| Colours | Colour families from `file_colour_families` (J-38): whites and creams, beiges and greiges, browns and woods, greens, blues, pinks and corals, yellows and ochres, reds and terracottas, greys and charcoals, blacks; plus named palettes ("Sage and beige") curated by staff | Livspace has no colour pages (two kitchen cabinet colour sub-collections only) |
| Materials | Wood and veneer, Laminate, Acrylic, PU paint, Marble, Granite, Quartz, Terrazzo, Ceramic and vitrified tile, Glass (fluted, frosted), Cane and rattan, Brass and metal, Stone, Concrete, Fabric | Livspace has surfaces pages, no material pages |
| Budget bands | Bands defined in section 3.3 | Livspace shows starting prices only |
| Ideas and guides | Editorial articles: how-to, materials explained, Vastu notes (with the fixed Vastu line), room guides | Livspace magazine |

Sub-collections are child nodes of a Rooms, Modular or Surfaces node, for example Kitchen: L-shaped, U-shaped, Parallel, Island, Open, Straight; Wardrobe: Sliding, Swing, Walk-in, Mirror; False ceiling: Single layer, Double layer, Cove, Peripheral; Kids bedroom: Shared, Study corner. Every child must have at least the minimum item count in section 11 before it goes live.

Total at launch target: 28 Livspace-equivalent categories plus Tatva's Homes types, Styles, Colours and Materials. Master plan phase B acceptance requires all 28 plus style, colour and material collections.

### 3.2 Collections versus taxonomy

A **taxonomy node** is a facet and a browse page (Rooms / Kitchen / L-shaped). A **collection** (proposed `collections`: `id`, `kind` (`taxonomy`, `editorial`, `seasonal`, `smart`), `node_id`, `title`, `slug`, `intro`, `cover_item_id`, `status`, `starts_at`, `ends_at`, `curated_by_staff_id`, `rule` jsonb for smart collections) is a named list on top: "Pooja corners for small flats", "Diwali lighting", "Sage kitchens". `collection_items` (`collection_id`, `item_id`, `position`, `pinned`, `added_by_staff_id`, `added_at`).

An **item** (the thing on a card) is one of: a `studio_designs` row (covers library and portfolio sources), a home tour (several images, proposed `kind = 'home'` with ordered images and room labels), or an article. G-05 decides whether item identity lives on `studio_designs` extended or a thin `collection_entries` table; extending `studio_designs` is preferred because search text, facets and hide already work there.

### 3.3 Budget bands (honest data only)

Prices to homeowners are blocked by D-EC-0601 ("No price reaches a homeowner"; pages read "Price not shown on Tatva yet"). Budget bands therefore ship in two stages:

1. **Until D-EC-0601 changes:** the Budget family is visible only as "Designs for compact homes" and "Space saving" style collections, with no rupee figure. No budget filter.
2. **After D-EC-0601 changes:** a band is shown only when its source is recorded: the professional's stated project cost band on the portfolio project, or a Tatva **Indicative estimate** from published rate cards (`rate_cards`, two-person publish). Bands are labelled with the 002 spec 2.6 words. A band is never inferred from neighbouring items.

## 4. Collection homepage `/collections`

Each section has a defined honest data source. A section with fewer items than its minimum is not drawn.

| Section | Data behind it | Minimum items (target) | Refresh |
|---|---|---|---|
| Featured | Staff-chosen collections and items (G-25 homepage slots), with start and end dates | 3 | On publish |
| Trending | Items ranked by real saves plus real detail views in the last 14 days, from `project_assets` saves and `idea_views` (or a new `design_views` table if `idea_views` cannot be extended), de-duplicated per member per day; minimum activity threshold so two views do not make a trend | 8 | Hourly job (proposed, maintenance queue) |
| Recently added | `published_at` descending over live items | 8 | On publish |
| Editor's picks | `collection_items.pinned` within an editorial collection | 6 | On publish |
| Popular rooms | Rooms nodes ordered by real item views in 30 days | 6 | Daily |
| Styles | Style nodes with item counts, cover from a staff-chosen item | 6 | On publish |
| Colour | Colour family tiles with real item counts from `file_colour_families` | 6 | Daily (J-38 runs hourly) |
| Material | Material nodes with real counts from `file_tags` of kind material | 6 | Daily |
| Space saving | The Space saving node plus items tagged `compact` | 6 | On publish |
| Luxury | Items tagged `luxe` style by staff, never by price | 6 | On publish |
| Budget | Hidden until section 3.3 stage 2 | n/a | n/a |
| Seasonal | `collections.kind = 'seasonal'` with `starts_at` and `ends_at` (Diwali, monsoon, wedding season) | 6 | On schedule |

"Trending" and "Popular" never use invented numbers or a "hot" label without the data. If the threshold is not met site-wide (likely at launch), the section is absent.

## 5. Card specification

| Part | Rule |
|---|---|
| Image | One image, aspect 4:5 on phone grids and 4:3 on desktop grids (G-01 fixes the token); `thumb` or `w400` variant with thumbhash placeholder (exists on the phone, `components/canvas/placeholder.ts`) |
| Title | Plain descriptive title, at most two lines, pattern "{Style} {room or unit} with {feature}" written by staff or the professional |
| Meta line | Up to two chips: room size when known with its measurement label ("12 x 10 ft · Estimated"), and style |
| Source | Credit line "Photo: {credit}" for licensed and professional items; "Made with AI" chip with icon for AI originals |
| Save | Icon button top right, 44 pt target; signed out opens sign-in and returns |
| Whole card | One link to the detail page; save is a separate focus stop |
| Home cards | Image count badge with a label ("7 photos"), BHK and type chips |
| Never on a card | Prices (D-EC-0601), ratings, "Book consultation" interstitials inside the grid |

## 6. Filters and sort

Livspace listings have no filters and no sort (reference study). Tatva adds:

| Filter | Applies to | Source | UI |
|---|---|---|---|
| Sub-collection | Rooms, Modular, Surfaces | `taxonomy_nodes` children | Chips row under the title |
| Style | All design families | `styles` via `portfolio_project_styles` and `file_tags` | Multi-select |
| Colour family | All | `file_colour_families` | Swatch multi-select with names (not colour alone) |
| Material | All | `file_tags` kind material | Multi-select |
| Room size | Rooms, Modular | Spec field `room_size_ft` | Small, Medium, Large bands defined per room in G-05 |
| Home BHK and type | Homes | Spec fields | Chips |
| Source | All | `content_channel` | "Real projects only" toggle (reuses `studio_preferences.real_projects_only`) and "Hide AI images" |

Sort: **Recommended** (editor's order, then recency), **Newest**, **Most saved** (real saves, 30 days). No price sort (D-EC-0601). Filters write to the query string (`?style=japandi&colour=greens`) so results can be shared.

## 7. Pagination

API: cursor pagination signed with `DISCOVERY_CURSOR_KEY` (the discovery module's existing pattern), page size 24 (target). Web: server-rendered numbered pages `?page=N` for the unfiltered listing (crawlable, distinct content per page, verified by a test: Livspace page 2 showed page 1 cards), plus "Show more" that appends with the cursor. Filtered views use the cursor only and are `noindex, follow`. Phone: windowed infinite list (existing `MasonryGrid.tsx` and `masonry-layout.ts`).

## 8. Detail page

### 8.1 Layout

1. Gallery: hero image plus further images (home tours show rooms in order with a room heading per image, which Livspace lacks).
2. Title (H1), credit line or "Made with AI".
3. Actions: Save, Share, Open in Studio, Create variation (section 9).
4. Spec block (section 8.2) with labels per field.
5. Notes by the professional or editor: "What we like", "Things to check" (plain prose, short).
6. Products in this design: only linked catalogue records, each with its match label (**Exact product**, **Similar product**); an image with no linked records shows only "Find similar products" (002 spec 2.1).
7. Made by: professional card linking to the verified profile (portfolio items), or the licence source (library items).
8. Similar designs: facet-based (same node, overlapping style and colour); embedding similarity plugs into the same slot later (D-VD-01, D-VD-02).
9. Breadcrumb: Collections / {family} / {node} / {child}.

### 8.2 Spec-field schema per family

Schema stored per node (`spec_schema_id`), fields typed (enum, text, size, list). Each value carries a state: `stated` (by the professional or source), `staff` (entered by staff from the source), `ai_read` (suggested by `ai-tag-suggest` or vision; shown only after staff confirm). Sizes follow the measurement labels (**Estimated** unless a site visit confirms). Empty fields are hidden, never filled with guesses.

| Family or node | Fields |
|---|---|
| Kitchen | Layout (L, U, parallel, island, straight, open), room size, shutter material, shutter finish, countertop, backsplash, storage features, appliances shown, style, colour, ideal for |
| Wardrobe | Type (sliding, swing, walk-in), door count, size W x D x H, carcass material, shutter material, shutter finish, mirror, internal features, style, colour |
| Bedrooms (master, guest, kids) | Room size, bed type, wardrobe type, wall feature, lighting, storage features, style, colour |
| Living, dining, foyer, home office, study | Room size, seating or table type, wall feature, lighting, storage features, style, colour |
| Bathroom | Size, wet and dry split, tile material and size, vanity, fixtures finish, lighting, style |
| Pooja room | Type (room, unit, wall, corner), material, door or jaali, lighting, direction (as a stated preference, with the Vastu line) |
| TV unit, crockery unit, home bar | Type (wall-mounted, floor), size, material, finish, storage, lighting |
| False ceiling | Type (single, double, cove, peripheral), material (gypsum, POP, wood), shape, lighting, finish, room |
| Wall paint, wallpaper, wall decor | Technique or pattern, colour names, finish, texture, room |
| Flooring, tile | Material, finish, size, pattern, colour, suitable for, room |
| Door, window | Type, material, glass, finish, hardware |
| Staircase | Type, tread material, railing material, lighting |
| Kitchen sink | Type, bowls, material, finish, faucet |
| Homes (BHK and type) | BHK, type, carpet area (with measurement label), city (only if the owner consents), rooms shown, modular items, style |

## 9. Save, share, open in Studio, create variation

| Action | What happens | Objects | Rights check |
|---|---|---|---|
| Save | Adds a project asset of kind `collection_item` to a chosen project or to the Library | `POST /projects/{id}/assets` (G-10) | `allowed_display` |
| Share | Copies a public link to the detail page (public items) | none | Public item only |
| Open in Studio | Creates a Studio reference from the item, then asks for the member's own room photo | Workspace reference (G-12) | `allowed_edit` and `allowed_ai_features` true, else the button is absent |
| Create variation | Runs an AI variation using the item as a style reference on the member's photo, or on the item itself only if the licence allows edit and AI | `ai_runs` via the gateway (G-11) | `allowed_ai_features`; output is private, labelled "Made with AI", never published back into Collections automatically |

`allowed_ai_training` is never used: no training pipeline exists and training is refused always (D-EV-06).

## 10. Content ingestion and licensing

### 10.1 Channels (existing `content_channel`)

`licensed_provider`, `professional`, `manufacturer`, `tatva_editorial`, `creator_direct`, `member` (only with explicit consent and the review path), `ai_generated`. Sources per D-G-03: Tatva editorial (own or commissioned photography), professional portfolios with consent, licensed providers checked by `scripts/content/licence-dry-run.mjs`, and AI-generated originals labelled as such.

### 10.2 Hard rules

1. **No Livspace images**, and no images copied from any other website. The reference study informs taxonomy and page structure only.
2. Every published item has a `content_licences` row with `allowed_display` true, or is an AI original with channel `ai_generated`.
3. Licence expiry hides the item (J-35 `library-expiry-sweep`); removal requests follow the existing clocks (`removal_requests`, `removal-sla-sweep`); removed fingerprints block re-upload (`removed_fingerprints` sha256 and pHash).
4. Every image goes through J-12 (sniff, re-encode, EXIF strip, moderation) before publishing; staging moderation is `staff_review`.
5. **AI originals and rule 7.** The visual discovery rules keep `ai_generated` content "out of Ideas and public profiles per AI rule 7" (`34/04-DATASET-AND-LICENSING.md`). Collections may show AI originals only in collections marked as AI concept collections, labelled "Made with AI" on every card and detail page, filterable out with "Hide AI images", and never in Ideas or on a professional's profile. G-09 must re-read rule 7 and record this as a decision row before publishing any AI original.
6. Prompts used to make AI originals are stored on the run; staff review each output before publishing.

### 10.3 Pipeline (G-06)

```
source registered (content_sources, licence recorded, dry run passed)
  -> import (J-36 library import; real providers added in G-06, FixtureProvider today)
  -> J-12 processing and moderation
  -> staff tagging: node, spec fields, style, colour (ai-tag-suggest offers, staff confirm)
  -> staff publish (library_assets status 'published'), audit_log row with reason
  -> search text refresh, sitemap refresh
```

## 11. Search indexing and quality rules

1. Text search: extend `studio_search_text` to include node labels, spec values and style and colour names; trigram index over the result. Synonyms from `tag_synonyms` (for example "mandir" to Pooja room, "almirah" to Wardrobe).
2. Facet counts computed by SQL over live items; cached briefly in Valkey.
3. Embedding similarity and search by photo are **not built** here. They wait on D-VD-01 (vector store) and D-VD-02 (embedding model and provider). The "Similar designs" slot and the search box accept an embedding source later without a page change.
4. Thin pages: a node or collection goes live only with at least 12 live items (target, G-05 confirms); below that it is not linked and not in the sitemap.

## 12. URL grammar

| Page | Pattern | Example |
|---|---|---|
| Collections home | `/collections` | |
| Family | `/collections/{family}` | `/collections/rooms` |
| Node | `/collections/{family}/{node}` | `/collections/rooms/kitchen` |
| Child node | `/collections/{family}/{node}/{child}` | `/collections/rooms/kitchen/l-shaped` |
| Editorial or seasonal collection | `/collections/c/{slug}` | `/collections/c/pooja-corners-for-small-flats` |
| Design detail | `/designs/{id}/{slug}` | `/designs/7k2m9q/sage-l-shaped-kitchen-with-quartz-counter` |
| Home tour detail | `/designs/{id}/{slug}` (same pattern, kind home) | |
| Guide | `/guides/{slug}` | |

Rules: lower case, hyphens, no trailing slash (the proxy enforces it). The id is short and stable; a changed slug 301s to the current one (as `professionals.previous_slugs` does). Filters live in the query string, never in the path beyond one child level. Phone deep links mirror the paths (`tatva://designs/{id}`).

## 13. SEO

- Title: "{Node label} designs and ideas | Tatva"; description written per node by staff. No "N+" counts and no month stamps.
- One H1 per page; breadcrumb with `BreadcrumbList` JSON-LD; listing pages `CollectionPage` plus `ItemList`; detail pages `CreativeWork` with `ImageObject` and the credit text we hold.
- Canonical: unfiltered node URL; `?page=N` pages are self-canonical; filtered and sorted views `noindex, follow`.
- Sitemaps: kinds `collections` and `designs` (`05_WEBSITE.md` section 9.3), with real `lastmod`.
- Internal links: node pages link to sibling nodes, matching styles and guides; detail pages link to their node and similar designs.
- Indexing stays off until `PUBLIC_INDEXING=on` (founder's step).

## 14. Admin and phone (summaries)

G-06 console: taxonomy editor (nodes, children, spec schemas, retire and replace), collection builder (add, order, pin, schedule), ingestion runs, tagging queue with AI suggestions shown as suggestions, publish with reason, removal and expiry views. All staff writes audited (`admin-audit-coverage.e2e.test.ts`).

G-08 phone: Collections segment in the Ideas tab, family and node screens, filters in a bottom sheet, detail screen with save to project, share sheet, "Open in Studio". Offline: first page of each opened node cached 24 hours (existing `offline-cache.ts`).

## 15. Acceptance (summary; full in G-05 to G-09)

1. All 28 Livspace-equivalent categories plus style, colour and material collections are browsable, each meeting the thin-page rule or hidden.
2. Filters and sort in section 6 work on web and phone; URLs are shareable.
3. Every detail page shows a spec block from its schema with states, and only real product links with match labels.
4. Every image has a recorded licence or is labelled "Made with AI"; no image from Livspace or any scraped source exists in storage.
5. Trending and popular sections are driven by real saves and views or are absent.
6. Staff can create, curate, schedule and moderate collections with audit rows.
