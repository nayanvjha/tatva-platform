# G-14: Canvas interior tools and asset import

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-14-canvas-interior-tools` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-14` |
| Depends on | G-13 (canvas engine), G-07 (collections on web), G-12 (Studio versions and project assets) |
| Gate | none. Prices stay hidden while D-EC-0601 holds. Catalogue items show only where the source permission allows display |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed (flag), one contracts minor bump. No migration expected |
| Flags | `features.canvas_interior_tools` (new, seeded off; registry id `canvas_interior_tools`); also needs `features.canvas_web` (G-13) |
| Docs to read | `docs/09_CANVAS.md` sections 5 to 7, 13, 15, `docs/07_COLLECTIONS.md` sections 5, 8, 9, `docs/08_STUDIO.md` sections 3, 8, `docs/api/API_PLAN.md` section 5 (`/canvas/documents/:id/import`), `docs/03_PRODUCT_ARCHITECTURE.md` sections 5.2, 8, `docs/database/DATA_MODEL.md` section 5, G-13 record, `docs/testing/TEST_STRATEGY.md` row G-14 |

## 1. Objective
Make the Canvas an interior design board: tools that place furniture and lighting product cards, material swatches, named palettes, inspiration from Collections with credits attached, textures as shape fills, arrangement presets and a client presentation frame with Present mode; and an import panel that brings in assets from Collections, Studio, uploads, catalogue, plans, project assets and existing boards, each with its rights check. Wire "Send to Canvas" from Studio and "Edit in Studio" from the canvas.

## 2. Inspect first
- G-13 code: `packages/core/src/scene/`, `apps/web/src/components/canvas/`, the import route and op batch route.
- Catalogue: `apps/api/src/modules/catalogue/` (`catalogue-browse.service.ts`, `catalogue-finishes.service.ts`, `catalogue-rules.ts`), migrations `0050_catalogue.sql` (`catalogue_variants.size_provenance` `demo_template` or `manufacturer_confirmed`), `0051_catalogue_finish_maps.sql`, `0059_catalogue_suppliers_sources.sql` (`catalogue_source_permissions`), `0062_redesign_products.sql` (match labels on redesign products).
- Colours: `file_features.dominant_colours` (`0013_visual_foundation.sql`, up to 6 `{hex, weight, role}`), `file_colour_families` (`0032`).
- Collections: G-05 reads (`/collections/items/:id`, licence and credit), `content_licences.attribution`.
- Studio: `redesign_versions` kept versions, G-12 history panel, `apps/web/src/components/ai-workspace/VersionList.tsx`.
- Plans: `home_plan_versions`, Plan Studio picture capture (`View3D.tsx`, `PlanThumb.tsx`), `plan_members` access.
- Boards: `board_items` kinds (`0015_boards.sql`, `0033_board_item_kind_post.sql`); phone `PresentScreen.tsx` and `present-copy.ts` for Present mode words.
- Record: catalogue permission flags available per source, how match labels are stored, and whether a plan snapshot needs a server render or can be a client capture uploaded as `canvas_asset`.

## 3. Dependencies and gates
- G-13, G-07 and G-12 DONE. If G-13 is skipped, skip this prompt. If G-07 or G-12 is skipped, build the other sources and list the missing ones.
- "Animate" in the image context menu stays absent until G-18.
- No AI calls in this prompt. "Find similar products" opens the existing catalogue search by facets; no embedding similarity (D-VD-01, D-VD-02).

## 4. Tasks
1. Import panel (left panel tab, 280 wide) with source tabs: Collections (search and filters from G-07), Studio (kept versions of the project's rooms), Uploads, Catalogue (furniture, lighting, materials), Plans (2D or 3D snapshot of a plan version), Project assets (G-10), Boards (existing board items). Drag onto the canvas or press Enter to place at the viewport centre (non-drag alternative).
2. Extend `POST /canvas/documents/:id/import` to every source kind in `API_PLAN.md` section 5 (`CanvasImport`: project asset, collection item, catalogue product, plan snapshot, upload file, board item). Server checks rights per source (table below), creates a `project_assets` row with provenance when the source is not already a project asset, and returns the element.
3. Furniture and lighting product cards: element type `product` with photo, name, maker, size line with its data state (002 spec 2.2, from `size_provenance`), no price. A card from a design shows **Exact product**, **Similar product**, **AI approximation** or **Custom concept**; a card added straight from the catalogue shows no match label. Context menu: View product, Swap for similar, Show match label detail, Copy, Delete.
4. Material swatches: element type `swatch` from `catalogue_finishes` (`swatch_hex`, family, tone, finish maps) and Collections material nodes; name always shown with the colour.
5. Palette: 3 to 7 chips with names and hex, extracted from a selected image (`file_features.dominant_colours`) or chosen from Collections colour families; a pure palette builder in `packages/core` (sorting by weight, de-duplicating near colours with a stated distance rule recorded at build).
6. Inspiration: Collections items placed as `image` elements whose credit line is part of the element (cannot be detached or hidden); "Made with AI" kept for AI originals.
7. Texture fill: a shape filled with a tiled finish map; refused when the licence does not allow display.
8. Arrangement presets for a frame (grid, hero plus four, triptych) as pure layout functions in `packages/core`; applied as one undoable op batch.
9. Client presentation frame preset: title block, project name, date, notes area; Present mode (full screen, frame by frame, arrow keys and swipe, Escape exits) with AI and credit labels visible.
10. Plan snapshot: element type `plan_snapshot` linked to a plan id and version; the picture is captured on the client from Plan Studio's 2D or 3D view and uploaded as `canvas_asset`; "Open plan" in its context menu; a newer plan version shows "Newer version available" with Update.
11. Studio links: "Send to Canvas" in the G-12 version toolbar (choose a document in the same project or create one) and "Edit in Studio" in the canvas image context menu (opens the source version; the result can come back as a new element).
12. Events: `canvas_import_used` (with source kind), `canvas_present_started`, `studio_sent_to_canvas`.

| Source | Rights check |
|---|---|
| Collections | `allowed_display`; credit attached and locked |
| Studio | Owner's own or project editor; AI label kept |
| Uploads | J-12 moderation |
| Catalogue | `catalogue_source_permissions` display permission |
| Plans | Plan owner or plan member (`plan-access.ts`) |
| Project assets | Rights snapshot from provenance, re-checked against the live licence |
| Boards | Board owner |

## 5. Front end
- Web canvas only, on `@tatva/ui-web` and G-02 icons (`furniture-place`, `material-*`, `cat-*`, `render`, `plan-view`, `view-3d`). Product cards and swatches use `ImageFrame` with `square` ratio.
- No placeholder buttons: a source tab with no permitted items shows its empty state ("No saved designs in this project yet." with "Browse collections"), never a dead button.
- Accessibility: every placed element announces kind, name and label ("Product card, Similar product"); colour chips announce names.

## 6. Back end and database
- No migration expected. If plan snapshots need a server-side render, stop and explain (new worker job).
- Import route changes keep `@Access` `MEMBER +web` with `projectAccess(edit)`, rate-limit id `canvas.import`, idempotency key; route and rate-limit coverage unchanged in count unless routes are added; OpenAPI updated.
- Deletion: no new tables; imported uploads are `canvas_asset` files already covered by G-13.

## 7. AI
None. AI images keep their label in every view, Present mode included.

## 8. Security and privacy
- Rights checked server-side on import and again on export (G-15).
- Catalogue cards never show supplier contact or prices while D-EC-0601 holds.
- Plan snapshots of a plan the member can read only; snapshot files are private.

## 9. Errors and edge cases
- Licence withdrawn after placement: element shows "No longer available" and is excluded from exports; the credit stays.
- Catalogue product retired: card keeps its last data with "No longer listed".
- Palette from an image without features yet: "Colours are still being read" and retry later.
- Very large import (many items dragged at once): batched into op batches within the size limit.
- Swap for similar when no similar product exists: menu item absent.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/core test`: palette builder, arrangement presets, product card label rules.
- `pnpm --filter @tatva/api test`: import e2e for each source (happy path and each refusal: licence not displayable, catalogue not permitted, plan not a member, board not owner), provenance written, idempotent retry.
- `pnpm --filter @tatva/web test`: import panel states per tab, credit cannot be removed, Present mode keyboard.
- `pnpm --filter @tatva/web e2e`: interior board journey on the stub (import a collection item, a Studio version, a product, a swatch, a palette from the image, a plan snapshot; apply a preset; present) at 375, 768, 1280.

## 11. Acceptance
Done when:
1. Imports from Collections, Studio, uploads, catalogue, plans, project assets and boards work with the rights checks in the table, proven by e2e.
2. Product cards show the right match label or none; no price appears anywhere.
3. Credits and "Made with AI" stay attached in edit and Present mode.
4. "Send to Canvas" from Studio and "Edit in Studio" from the canvas round-trip a version.
5. Screenshots of an interior board with the import panel open, a product card selected and Present mode at 375, 768 and 1280 widths.

## 12. Out of scope
Exports, comments, versions and share roles (G-15); realtime (G-16); phone (G-17); Animate (G-18); embedding similarity; prices.

## 13. Stop-and-explain points
- A server render job for plan snapshots.
- Any need to copy licensed image bytes into a new file rather than reference them: stop.

## 14. Reporting
1. Technical report: tools, sources, routes changed, numbers taken, tests and results, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-14 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes.
