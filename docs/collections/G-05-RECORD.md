# G-05 record: collections data model and taxonomy

Date: 25 Nov 2026. Branch `claude/track-g-05-collections`, cut from `main` `8af694ab`. Run in the G-04 session (founder's single-session instruction, 25 Nov 2026).
Prompt: `docs/implementation-prompts/G-05-COLLECTIONS-DATA-MODEL.md`. Numbers reserved: migration **0081**, seed **081**, contracts **0.145.0**.

## 1. Options note (D-G-02 stop-and-explain), written before the migration

### Evidence (inspected 25 Nov 2026)

- `studio_designs` (0025) already holds every publishable design: idea designs (`source_kind = 'idea'`, a portfolio image), licensed library designs (`'licensed'`, a `files` row with `attribution`), AI concepts (`'ai_concept'`, `studio_designs_ai_label_ck` forces `attribution.label = 'ai_concept'`) and member posts. It carries `search_text` (built by `studio_search_text`, 0028) and the feed indexes.
- A library asset can only be `published` with a `studio_design_id` (`library_assets_published_ck`, 0031). So every displayable library image already has a `studio_designs` row.
- The one rights rule for a library design is the view `library_designs_eligible` (0031): asset published and unexpired, licence started and unexpired, `allowed_display`, `allowed_commercial`, not hotlink only, attribution text, file clean, approved and of purpose `library_asset`, and the external switch for non-Tatva files.
- J-35 (`apps/worker/src/content/library-expiry.ts`) moves an expired asset to `expired` and hides its Studio design in the same transaction. Anything that reads through `studio_designs.status = 'published'` plus the eligible view drops it at once.
- Idea designs follow `ideas_eligible` (0028), the P8 public image and professional rule.
- `studio_categories` (10 rows, seed 018: Living rooms, Bedrooms, Modular kitchens, Pooja corners, Wardrobes and storage, Bathrooms, Balconies and terraces, Dining, Study and work, Small homes) are coarse Studio feed groups, `category_id NOT NULL` on every design.
- Visual taxonomy: `tags` (kinds `material`, `colour_family`, `furniture`, `lighting`, `feature`, `theme`), `tag_synonyms`, `file_tags`, `file_colour_families` (11 colour families: white, cream, beige, brown, sage, olive, mustard, terracotta-red, blue, grey, black) and `styles` (16 rows). Materials have 12 tags.
- Saves: `board_items` carries `studio_design_id` (0038) or `portfolio_image_id` with `added_by_user_id` and `created_at`, so "Most saved, 30 days" can count real saves.
- `feature-flags.ts`: `collections` means Boards (TD-06); `design_collections` is free.

### Options

| Option | What | For | Against |
|---|---|---|---|
| A. Extend as DATA_MODEL section 2 | New `taxonomy_nodes`, `collection_spec_fields`, `collections`, `collection_items` (exactly one of `studio_design_id`, `library_asset_id`), `collection_item_nodes` | Matches the plan and the prompt's names; an unpublished library asset could be staged | A library item would need its own rights path unless resolved through its design |
| B. Extend `studio_designs` only and bridge `studio_categories` | Same tables, but items point only at `studio_designs` | One rights rule (the design and its eligible view) | Drops the `library_asset_id` reference the prompt and DATA_MODEL name |
| C. A separate store | Own images, rights and moderation | none | Duplicates the rights logic D-G-02 forbids |

### Answers to the four questions

(a) `studio_categories` relation: **bridge**. Nodes get a nullable `studio_category_id` pointing at the closest Studio group (Kitchen to Modular kitchens, Pooja room to Pooja corners, and so on). Nothing in `studio_categories` is changed, dropped or renamed.
(b) Item reference: **both columns, one rule**. `collection_items` keeps `studio_design_id` and `library_asset_id` (exactly one), as DATA_MODEL says, but every public read resolves a library item to its asset's `studio_design_id` and applies the design rules plus `library_designs_eligible`. So rights live in one place and J-35 hides collection items with no new job code.
(c) 07's `family` versus DATA_MODEL's `kind`: the column is named `kind` (DATA_MODEL) but its values are 07's families (`rooms`, `modular`, `surfaces`, `homes`, `styles`, `colours`, `materials`, `budget`, `guides`), because the URL grammar (07 section 12) needs the family and DATA_MODEL's `category` cannot tell Modular from Surfaces. 07's `spec_schema_id` becomes the per-node `collection_spec_fields` rows; 07's `starts_at` and `ends_at` and DATA_MODEL's `status` and `published_at` are all kept on `collections`, together with 07's collection `kind` (`taxonomy`, `editorial`, `seasonal`, `smart`) and `rule` jsonb for smart collections. Nodes also keep 07's `description`, `seo_title`, `seo_description`, and gain `style_id` (styles live in `styles`, not `tags`). Recorded in `docs/database/DATA_MODEL.md`.
(d) Rights enforcement: **trigger at write, view at read**. A `BEFORE INSERT OR UPDATE` trigger on `collection_items` refuses a design that is not published, a member post, a library asset that is not published or whose licence lacks `allowed_display`, and an AI concept without `made_with_ai = true`. The view `collection_items_visible` applies the full read rule (live collection in its dates, published design, eligible licence or idea, clean file), so a later expiry or withdrawal hides the item without touching the row.

### Choice

**Option A with B's single rights path** (both reference columns; reads resolve through the design). This is "extend", matching D-G-02 (DECIDED default, master plan 8.1). No existing column is dropped or renamed and no new `content_channel` value is needed, so no stop for the founder.

## 2. What was built

- **Migration 0071** (`packages/db/migrations/0081_collections.sql`): `taxonomy_nodes`, `collection_spec_fields`, `collections`, `collection_items`, `collection_item_nodes`; trigger `collection_items_guard` (write rule); view `collection_items_visible` (read rule); `studio_search_text` v2 (node titles and synonyms, stated or staff spec values, style names, colour family names); `ai_file_is_owned_by_project()` also keeps collection covers (task 4: J-15 removes a file's bytes before its row, so a RESTRICT cover needs the guard). Header with purpose, deletion coverage and rollback order. Named checks, partial unique slug indexes, grants as 0025 and 0031 (`tatva_app`, `tatva_worker`, `tatva_ai` read; `tatva_admin` write).
- **Schema mirror**: `packages/db/src/schema.ts` (`M38_COLLECTION_TABLES` and five tables); parity and constraint test `packages/db/src/collections-schema.test.ts`.
- **Seed 068**: the launch taxonomy as draft, spec fields, synonyms, settings (counts below).
- **Contracts 0.145.0**: `collections.ts`, flag `design_collections`, nine error codes, OpenAPI for five routes.
- **API** (`apps/api/src/modules/collections/`): `collections.query.ts` (facet query builder: SQL text with numbered parameters only), `collections.service.ts`, `collections.controller.ts`. Routes: `GET /taxonomy/nodes` (public, `taxonomy.nodes`), `GET /collections` (`collections.list`), `GET /collections/:slug` (`collections.read`), `GET /collections/:slug/items` (`collections.items`), `GET /collections/items/:id` (`collections.item`); per-address buckets; signed cursors with `DISCOVERY_CURSOR_KEY`, bound to collection, filters and sort; facet counts cached 60 s in Valkey; switch off answers `404 FEATURE_OFF`; a retired node answers `TAXONOMY_NODE_NOT_FOUND` with `details.replacement`.
- **Settings keys**: `features.design_collections`, `collections.min_live_items` (12, target), `collections.page_size` (24, target).
- **Worker**: J-35 needed no code change: it hides the Studio design, and every collection read goes through the design. Test added.

## 3. Seed counts (seed 081, all `draft`)

| Family | Top-level nodes | Children | Bridges |
|---|---|---|---|
| Rooms | 11 | 8 (Kitchen: 6 layouts; Kids bedroom: 2) | 11 to Studio groups |
| Modular spaces | 6 | 4 (Wardrobe types) | 3 to Studio groups |
| Surfaces | 10 | 4 (False ceiling types) | none |
| Homes | 10 (5 BHK, 5 types) | 0 | none |
| Styles | 18 | 0 | 15 to `styles` rows (Boho, Eclectic, Coastal have no style row yet) |
| Colours | 10 | 0 | 9 to colour family tags (Pinks and corals has none) |
| Materials | 15 | 0 | 9 to material tags |
| Budget | 0 | 0 | D-EC-0601: no node |
| **Total** | **80** | **16** | 96 nodes |

Spec fields: 234 rows across 35 nodes (07 section 8.2 families; every Homes node carries the Homes fields). Synonyms on 14 nodes (for example "mandir", "puja room" on Pooja room; "almirah" on Wardrobe; "rasoi" on Kitchen). No node is live: G-06 publishes nodes that meet the thin-page rule.

## 4. Tests and checks

| Check | Result |
|---|---|
| `@tatva/db` vitest (full, real Postgres) | 264 passed, 1 failed: "TB-2 seed 020 ... never-says list", **pre-existing on main** |
| New `collections-schema.test.ts` (parity, exactly one source, slug unique per family and parent, retired replacement, guard refusals, read view on expiry, removal, hidden design, unpublished and seasonal dates, seed counts, search text v2, J-15 guard) | 11 passed |
| Migration forward on a database at 0070 with existing designs | applied 0071 only; existing search text rebuilt; 96 nodes seeded |
| Forward on a copy of local data | **not possible**: the only local database (`tatva_dev`) is an older Drizzle-migrated schema, not this repository's migrator |
| `@tatva/contracts` vitest | 524 passed (new `collections.test.ts`: flag `design_collections` exists, `collections` still Boards; errors; filters refuse a price) |
| `@tatva/api` unit `collections.query.test.ts` (no query value in SQL text, sorts, facets) | 4 passed |
| `@tatva/api` `collections.e2e.test.ts` (switch, tree and retired replacement, list, detail and facets, every filter, newest and most saved, cursor stability across pages for all three sorts, cursor from other filters refused, spec states with AI-read hidden, similar, licence refusal, expiry hides) | 11 passed |
| `route-coverage`, `rate-limit-coverage`, `settings-keys`, `feature-flags.e2e` | 184 passed |
| Studio, library and Ideas search API suites (search text function changed) | 209 passed (13 files) |
| `@tatva/worker` `library-jobs.test.ts` (new: J-35 hides collection items, row kept) | passed |
| `@tatva/worker` `deletion-diff.test.ts` | new G-05 case passes; 1 failure **pre-existing**: `spatial_captures.updated_by_user_id` (SI-003) is not covered by J-10 or the keep list |
| API typecheck | pass |
| `pnpm check` (full) | not run (shared machine); package suites above instead |

## 5. Gaps

- Forward migration on a copy of real local data: not possible here (section 4).
- Three style nodes and one colour node have no existing `styles` or tag row to bridge to; they match through explicit item nodes only.
- Facets show live nodes only, so every facet is empty until G-06 makes nodes live.
- "Most saved" counts board saves of the design or its photo; saves to projects arrive with G-10.
- Pre-existing failures recorded above (TB-2 seed 020; `spatial_captures` deletion coverage).
