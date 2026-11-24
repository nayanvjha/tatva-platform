# G-05: Collections data model and taxonomy

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-05-collections-data-model` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-05` |
| Depends on | G-03 |
| Gate | D-G-02 (extend, do not fork). Default applies unless the founder has recorded otherwise. **Stop-and-explain point**: inspect, write the options note in the record, then the migration; stop for the founder if the evidence contradicts the default |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: one migration (tables), one seed (taxonomy nodes and settings), one contracts minor bump. At writing time main had migrations to 0070, seeds to 062 and contracts at 0.133.0 taken; never trust this line over the file |
| Flags | `features.design_collections` (new, seeded off; registry id `design_collections`). **Not `collections`**: that id already exists in `packages/contracts/src/feature-flags.ts` (around line 232) and means Boards (TD-06). Never reuse or rename it in this prompt |
| Docs to read | `docs/00_MASTER_PLAN.md` sections 3, 8, `docs/07_COLLECTIONS.md` (all), `docs/reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md` section 10, `docs/database/DATA_MODEL.md` sections 1, 2, 12, `docs/api/API_PLAN.md` sections 1, 2, `docs/13_BACKEND.md` sections 2, 7, `docs/testing/TEST_STRATEGY.md` row G-05 |

## 1. Objective
Create the collections data model on top of the existing rights, taxonomy and design tables: `taxonomy_nodes`, `collection_spec_fields`, `collections`, `collection_items`, `collection_item_nodes` (names as in `docs/database/DATA_MODEL.md` section 2), seed the launch taxonomy (28 Livspace-equivalent categories plus Homes, Styles, Colours, Materials), extend search text, and ship the public read API (`API_PLAN.md` section 2, read routes). Items point at existing `studio_designs` or `library_assets` rows; no image is copied and no parallel rights store is created.

## 2. Inspect first
- `packages/db/migrations/0025_studio.sql` (`studio_categories`, `studio_designs`: `source_kind`, `attribution`, `studio_designs_ai_label_ck`, feed indexes), `0028_studio_search_and_speed.sql` (`studio_search_text`, trigram index), `0031_content_library.sql` (`content_sources`, `content_licences` with `allowed_display` and friends, `library_assets` status workflow, `content_sources_never_ck`), `0013_visual_foundation.sql` (`tags`, `tag_synonyms`, `file_tags`, `taxonomy_versions`, `file_features`), `0017_ideas.sql` (`styles`, `portfolio_project_styles`), `0032_search_and_facets.sql` (`file_colour_families`), `0044_inspiration.sql` (`idea_views`).
- API: `apps/api/src/modules/studio/` (`facets.query.ts`, `studio.query.ts`, `search-aids.service.ts`), `apps/api/src/modules/library/library-reader.ts` (rights-first reader), `apps/api/src/modules/discovery/public-reads.controller.ts` (public read path, signed cursor with `DISCOVERY_CURSOR_KEY` in `apps/api/src/config/env.ts`), `apps/api/src/modules/taxonomy/`, `apps/api/src/modules/admin-taxonomy/`.
- `packages/db/src/schema.ts` and the parity test pattern `packages/db/src/ard-engine-schema.test.ts`.
- `packages/contracts/src/feature-flags.ts` (confirm `collections` means Boards; confirm `design_collections` is free).
- Record in the options note: (a) how `studio_categories` relates to the proposed Rooms, Modular and Surfaces nodes (map, replace or bridge); (b) whether `collection_items` should reference `studio_designs` only (07 section 3.2 prefers extending `studio_designs`) or both `studio_designs` and `library_assets` (DATA_MODEL section 2); (c) how 07's `family` and `spec_schema_id` and seasonal `starts_at`, `ends_at` fit DATA_MODEL's `kind`, `collection_spec_fields` and `status`, `published_at`; (d) whether rights are enforced by trigger or service.

## 3. Dependencies and gates
- G-03 DONE or PARTIAL.
- **Stop-and-explain (D-G-02).** Before writing any migration, write a short options note in the record (at least: A extend as DATA_MODEL proposes; B extend `studio_designs` only and bridge `studio_categories`; C a separate store) with evidence from section 2 and the recommended option. Proceed with A or B if the evidence supports "extend". If the evidence shows extending would break existing Studio or library behaviour, or needs a drop or rename of an existing column, **stop and ask the founder**; build nothing.
- Budget bands: hidden while D-EC-0601 holds (07 section 3.3); the `budget_band` node kind may exist but no node is seeded live.

## 4. Tasks
1. Options note (section 3) in the record; then the chosen design. Keep DATA_MODEL names unless the note gives a reason; record any rename in `docs/database/DATA_MODEL.md`.
2. Migration (one file, header with purpose, deletion coverage and rollback order as 0065): `taxonomy_nodes` (kind, slug, parent, title, position, status `draft|live|retired`, `replacement_id`, `tag_id`, plus `description`, `seo_title`, `seo_description` from 07 if the note keeps them), `collection_spec_fields` (typed fields per node), `collections` (slug, title, dek, primary node, cover file RESTRICT, status `draft|scheduled|live|unpublished`, `published_at`, `unpublished_at`, kind `taxonomy|editorial|seasonal|smart` with `rule` jsonb if kept), `collection_items` (exactly one of `studio_design_id`, `library_asset_id`; `position`; `spec` jsonb with per-value state `stated|staff|ai_read`; `made_with_ai`; `pinned`), `collection_item_nodes`. Named CHECK constraints, indexes per DATA_MODEL, grants following 0025 and 0031 (`tatva_app` read, `tatva_admin` write, `tatva_worker` read).
3. Rights: refuse an item whose licence lacks `allowed_display`, or whose `studio_designs` row is not published; AI originals only with `made_with_ai = true` and the `ai_concept` label. Choose trigger or service per the note; test both paths.
4. Register `cover_file_id` with `ai_file_is_owned_by_project()` only if that function is the RESTRICT guard for files the worker purges (check J-15 in `apps/worker/src/media/purge-files.ts`); otherwise record how J-15 skips cover files.
5. Mirror in `packages/db/src/schema.ts`; add `packages/db/src/collections-schema.test.ts` parity test.
6. Seed: launch taxonomy from `07_COLLECTIONS.md` section 3.1 as `draft` nodes (Rooms 11, Modular spaces 6, Surfaces 10, Homes by BHK and type, Styles mapped to `styles` rows, Colours mapped to `file_colour_families` families, Materials) with sub-collection children; spec fields per family from 07 section 8.2; synonyms ("mandir" to Pooja room, "almirah" to Wardrobe) into `tag_synonyms` if missing. Nodes go `live` only through G-06 when they meet the thin-page rule. Settings: `collections.min_live_items` (12, labelled a target), `collections.page_size` (24, target), `features.design_collections` off.
7. Search: extend `studio_search_text` (new function version, not an in-place edit of a used function if risky) to include node labels, spec values, style and colour names; refresh the trigram index.
8. Facet query builder in `apps/api/src/modules/collections/collections.query.ts`: filters by node, child, style, colour family, material, room size band, BHK and type, source (real projects only, hide AI images); sorts Recommended, Newest, Most saved (real saves, 30 days); counts per option by SQL over live items, cached briefly in Valkey.
9. Public read routes (new `collections` module): `GET /taxonomy/nodes`, `GET /collections`, `GET /collections/:slug`, `GET /collections/:slug/items`, `GET /collections/items/:id` with the access, rate-limit ids and contracts in `API_PLAN.md` section 2. Signed cursor with the discovery key. Feature off answers `404 FEATURE_OFF`.
10. Contracts in `packages/contracts/src/collections.ts`; OpenAPI register file; error codes `COLLECTION_NOT_FOUND`, `LICENCE_NOT_DISPLAYABLE`, `TAXONOMY_IN_USE`.
11. Flag registry entry `design_collections` (`built: true`, backing `feature('design_collections')`).

## 5. Front end
None in this prompt (console is G-06, web G-07, phone G-08). No placeholder pages.

## 6. Back end and database
- Tables and routes in sections 4.2 and 4.9; every route has `@Access` (`OPTIONAL` for list and detail, `PUBLIC` with `@Public()` for the node tree) and `@RateLimit`; all added to `apps/api/test/route-coverage.test.ts` and `rate-limit-coverage.test.ts`.
- Deletion: these are staff-owned tables with no member data; J-10 is not involved. Record that in the migration header and add a line to `apps/worker/test/deletion-diff.test.ts` (or its equivalent) so the deletion coverage check knows the tables are intentionally excluded. J-35 (`library-expiry-sweep`) must hide items whose licence expired: extend it or the reader, and test it.

## 7. AI
None. `ai_read` spec values come later from `ai-tag-suggest` and are shown only after staff confirm (G-06).

## 8. Security and privacy
- Public reads go through the rights-first path; an item whose licence was withdrawn disappears from every read.
- `content_sources_never_ck` stays the guard against sources named pinterest, instagram or houzz; no Livspace image or URL is stored anywhere (seed contains labels only).
- Facet inputs validated by zod; no raw SQL fragments from query strings.

## 9. Errors and edge cases
- Retired node: read answers with `replacement` so the web can 301.
- Slug clash within a kind: unique constraint; seed fails loudly.
- Item whose source design is unpublished later: hidden from reads, row kept.
- Cursor from another filter set: rejected (`BAD_CURSOR` or existing code).
- Facet counts with zero items: option hidden, not shown as 0.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/db test`: migration applies on a fresh database; `collections-schema.test.ts` parity; constraint tests (exactly one source, slug unique per kind).
- `pnpm --filter @tatva/api test`: `collections.e2e.test.ts` (list, filters, sort, cursor stability across pages, detail with spec states, licence refusal `LICENCE_NOT_DISPLAYABLE`, expired licence hides, feature off 404, retired node replacement); unit tests for the facet query builder; route and rate-limit coverage.
- `pnpm --filter @tatva/worker test`: expiry sweep hides collection items.
- `pnpm --filter @tatva/contracts test`: flag registry (`design_collections` exists, `collections` unchanged).

## 11. Acceptance
Done when:
1. The options note is in the record before the migration commit, and the chosen option matches D-G-02 or the founder's recorded answer.
2. The migration applies forward on a fresh database and on a copy of local data; `schema.ts` parity passes.
3. The seed creates every node in 07 section 3.1 as draft with spec fields; the record lists counts per family.
4. Public read routes return correct results for each filter and sort in 07 section 6 (e2e), behind `features.design_collections`.
5. No image bytes were copied; every item resolves to an existing `studio_designs` or `library_assets` row with a displayable licence or an AI label.

## 12. Out of scope
Console screens and ingestion (G-06); web and phone pages (G-07, G-08); content (G-09); save to project (G-10); embedding similarity (D-VD-01, D-VD-02); budget figures (D-EC-0601).

## 13. Stop-and-explain points
- D-G-02, as section 3: options note first; stop for the founder if the evidence contradicts "extend".
- Any need to drop or rename a column on `studio_designs`, `studio_categories`, `library_assets` or `tags`: stop.
- A need for a new `content_channel` enum value: own migration file, recorded in the note.

## 14. Reporting
1. Technical report: options note, migration, seed and contracts numbers, tables, routes, tests and results, seed counts.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-05 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes, and it would apply this migration on staging.
