# G-05 record: collections data model and taxonomy

Date: 25 Nov 2026. Branch `claude/track-g-05-collections`, cut from `main` `8af694ab`. Run in the G-04 session (founder's single-session instruction, 25 Nov 2026).
Prompt: `docs/implementation-prompts/G-05-COLLECTIONS-DATA-MODEL.md`. Numbers reserved: migration **0071**, seed **068**, contracts **0.139.0**.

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
(c) 07's `family` versus DATA_MODEL's `kind`: the column is named `kind` (DATA_MODEL) but its values are 07's families (`rooms`, `modular`, `surfaces`, `homes`, `styles`, `colours`, `materials`, `budget`, `guides`), because the URL grammar (07 section 12) needs the family and DATA_MODEL's `category` cannot tell Modular from Surfaces. 07's `spec_schema_id` becomes the per-node `collection_spec_fields` rows; 07's `starts_at` and `ends_at` and DATA_MODEL's `status`, `published_at` are both kept on `collections`, with 07's `kind` there named `collection_kind`... no: named `kind` on `collections` (`taxonomy`, `editorial`, `seasonal`, `smart`) and `rule` jsonb for smart collections. Nodes also keep 07's `description`, `seo_title`, `seo_description`, and gain `style_id` (styles live in `styles`, not `tags`). Recorded in `docs/database/DATA_MODEL.md`.
(d) Rights enforcement: **trigger at write, view at read**. A `BEFORE INSERT OR UPDATE` trigger on `collection_items` refuses a design that is not published, a member post, a library asset that is not published or whose licence lacks `allowed_display`, and an AI concept without `made_with_ai = true`. The view `collection_items_visible` applies the full read rule (live collection in its dates, published design, eligible licence or idea, clean file), so a later expiry or withdrawal hides the item without touching the row.

### Choice

**Option A with B's single rights path** (both reference columns; reads resolve through the design). This is "extend", matching D-G-02 (DECIDED default, master plan 8.1). No existing column is dropped or renamed and no new `content_channel` value is needed, so no stop for the founder.
