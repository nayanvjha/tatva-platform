# G-07: Collections discovery on the web

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-07-collections-web` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-07` |
| Depends on | G-05, G-06, G-01, G-02 |
| Gate | none. Price-related parts stay hidden while D-EC-0601 holds; embedding similarity stays off (D-VD-01, D-VD-02) |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one contracts minor bump (events, sitemap kinds); a migration only if task 9 needs a `design_views` table |
| Flags | Uses `features.design_collections` from G-05 (not the Boards flag `collections`, TD-06). No new flag |
| Docs to read | `docs/07_COLLECTIONS.md` (all), `docs/05_WEBSITE.md` sections 3, 4.4 to 4.6, 9, `docs/api/API_PLAN.md` section 2, `docs/04_DESIGN_SYSTEM.md` sections 7, 10, `docs/reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md` section 10.4 (behaviour only; URL grammar follows 07 section 12, not the `/ideas` grammar in that study), `docs/03_PRODUCT_ARCHITECTURE.md` section 8, `docs/testing/TEST_STRATEGY.md` row G-07 |

## 1. Objective
Build the public Collections experience in `apps/web` `/site`: collections home, family, node and child listings, editorial and seasonal collections, design detail pages with spec blocks, filters and sort that write to the query string, crawlable pagination, save and share, facet-based "similar designs", search integration and SEO. Every section is driven by real data or is absent.

## 2. Inspect first
- G-05 and G-06 records; `apps/api/src/modules/collections/` and `packages/contracts/src/collections.ts`.
- Web: `apps/web/src/app/site/ideas/`, `apps/web/src/app/site/products/` (listing and card patterns), G-03 `SiteImage`, G-01 `ImageFrame`, `apps/web/src/lib/seo.ts`, `sitemap.ts`, `robots.ts`, `apps/web/src/proxy.ts` (lower case, no trailing slash).
- Save today: `apps/api/src/modules/boards/` (`board_items`) and the save route `POST /collections/items/:id/save` proposed in `API_PLAN.md` section 2; check whether boards save already exists for studio designs (`apps/api/src/modules/studio/studio.controller.ts`).
- Views and saves for Trending: `idea_views` (`0044_inspiration.sql`), `board_items` timestamps, J-23 feed refresh, J-37 popular searches.
- Catalogue product links and match labels: `apps/api/src/modules/catalogue/`, `room_redesign_products` (0062).
- Record: which homepage sections can meet their minimum item counts today (expected: few or none on staging), and whether `idea_views` can count collection item views.

## 3. Dependencies and gates
- G-05 and G-06 DONE. If either is skipped, skip this prompt and list it.
- "Open in Studio" and "Create variation" (07 section 9) need G-10, G-11 and G-12. Until those ship, the buttons are **absent** (not disabled), and the record lists them as left for G-12.
- "Save" writes `board_items` now; when G-10 lands, G-10 or G-12 adds "save to project". Do not build project assets here.
- Budget filters and bands: absent while D-EC-0601 holds.

## 4. Tasks
1. Routes (07 section 12): `/collections`, `/collections/[family]`, `/collections/[family]/[node]`, `/collections/[family]/[node]/[child]`, `/collections/c/[slug]`, `/designs/[id]/[slug]` (a changed slug 301s to the current one), `/guides/[slug]` only if guide content exists (else no route).
2. Collections home sections (07 section 4) with their minimum counts as targets from settings: Featured, Trending, Recently added, Editor's picks, Popular rooms, Styles, Colour, Material, Space saving, Luxury (staff-tagged `luxe`, never by price), Seasonal. A section below its minimum is not drawn. Trending and Popular never show a "hot" label without data.
3. Card (07 section 5) as `CollectionCard` in `apps/web/src/components/collections/`: one `ImageFrame` (ratio per G-01 tokens: `portrait` on phone grids; desktop ratio decided here and recorded, 07 asks for 4:3 but G-01 moves 4:3 to 3:2), title up to two lines, up to two chips (room size with measurement label, style), credit line or "Made with AI" chip, save `IconButton` (44 px target; signed out opens sign-in and returns), the whole card one link. Home cards: photo count, BHK and type chips. Never prices, ratings or interstitials.
4. Filters and sort (07 section 6): sub-collection chips, style, colour family (swatch with names, never colour alone), material, room size band, BHK and type, "Real projects only", "Hide AI images"; sort Recommended, Newest, Most saved. Desktop: filter bar; below 1024 px: filters in a `Sheet`. Query string holds state (`?style=japandi&colour=greens`); Back restores.
5. Pagination (07 section 7): numbered server-rendered `?page=N` for unfiltered listings, self-canonical and with distinct content (test that page 2 differs from page 1); "Show more" appends with the cursor; filtered views use the cursor and are `noindex, follow`.
6. Detail page (07 section 8.1): gallery (home tours with room headings in order), H1, credit or "Made with AI", actions Save and Share (Open in Studio and Create variation absent until G-12), spec block from the node's schema with value states (hidden when empty, never guessed; sizes **Estimated** unless site verified), notes, products only from linked catalogue records with **Exact product** or **Similar product**, else "Find similar products"; made by (verified professional card or licence source), similar designs by facet overlap, breadcrumb.
7. Share: copy link to the public detail page; Web Share API where available; `share_link_copied` event.
8. Search: `/search` (from G-04) includes collection items and nodes via the extended search text; synonyms work ("mandir").
9. Views for Trending: record detail views de-duplicated per member or per anonymous session per day. Reuse `idea_views` if its shape allows; otherwise stop and write a note on a `design_views` table before migrating (section 13).
10. Trending job: hourly on `maintenance`, real saves plus views in 14 days, minimum activity threshold from settings; writes a cached ranking; nothing when below threshold.
11. SEO (07 section 13): titles "{Node label} designs and ideas | Tatva", staff descriptions, one H1, `BreadcrumbList`, `CollectionPage` plus `ItemList`, `CreativeWork` with `ImageObject` and credit text; sitemap kinds `collections` and `designs` with real `lastmod`; nodes below the thin-page rule are not linked and not in the sitemap.
12. Nav: add Collections to the G-03 header and footer when `features.design_collections` is on; add the collections strip to the G-04 homepage section.
13. Events: `collection_viewed`, `design_viewed`, `design_saved`, `filter_applied`, `share_link_copied` in the catalogue and coverage test.

## 5. Front end
- Web public on `@tatva/ui-web` and the G-02 registry; grid 4, 8, 12 columns; 2, 3, 4 cards per row (05 section 7). Images through `SiteImage` with thumbhash placeholders.
- No placeholder buttons: Open in Studio and Create variation are not rendered until they work.
- Empty states: "No designs match these filters." with "Clear filters"; a node with no live items is not reachable.
- Accessibility: filters are form controls with labels; swatches have names; save button label "Save {title}".

## 6. Back end and database
- Uses G-05 read routes; adds `POST /collections/items/:id/save` (`MEMBER` `+web`, `@RateLimit` id `collections.save`, contract `SaveToBoardRequest`, idempotency key) if not already present, writing `board_items`. Added to route and rate-limit coverage; OpenAPI.
- Trending ranking cache in Valkey or a small table chosen in the record (prefer Valkey).
- Deletion: `board_items` are already covered by J-10. A new views table (if any) must join J-10 and its test in this prompt.

## 7. AI
None. AI originals display only with their label; "Hide AI images" removes them.

## 8. Security and privacy
- Anonymous view counting uses a short-lived random session id, not IP or fingerprinting; no third-party analytics.
- Only items with displayable licences reach the page (server enforced in G-05).
- Signed-out save never stores anything before sign-in.

## 9. Errors and edge cases
- Retired node URL: 301 to the replacement.
- Item hidden after expiry while a member has it saved: board shows "No longer available", not a broken image.
- `?page=` beyond the last page: 404 with a link to page 1.
- Unknown filter value in the URL: ignored and removed from canonical; no 500.
- Slow facet counts: listing renders, counts fill when ready.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/web test`: card renders credit or AI chip, never a price; filter state to query string and back; section hidden below minimum; spec block hides empty fields.
- `pnpm --filter @tatva/web e2e`: `e2e/collections.spec.ts` at 375, 768, 1280 and 1440 (browse family, node, child; filter; sort; page 2 differs; detail; save signed out returns after sign-in; share copies the canonical URL); axe on home, node and detail.
- `pnpm --filter @tatva/api test`: save route e2e (happy, signed out, wrong role, idempotent retry); views de-duplication.
- `pnpm --filter @tatva/worker test`: trending job threshold.

## 11. Acceptance
Done when:
1. With the flag on and G-06 test content, a visitor can browse every live node, filter, sort, page, open a detail page with a spec block, save and share; URLs are shareable and restore state.
2. Trending and Popular sections are driven by real data or absent (shown in the record with counts).
3. No card or detail page shows a price, rating or invented count.
4. Sitemaps list only live nodes and items with real `lastmod`.
5. Screenshots of collections home, a node listing with filters open, and a detail page at 375, 768 and 1280 widths.

## 12. Out of scope
Phone (G-08); launch content (G-09); Open in Studio and Create variation (G-12); save to project (G-10 and G-12); embedding similarity and photo search (D-VD-01, D-VD-02); budget bands (D-EC-0601).

## 13. Stop-and-explain points
- A new `design_views` table (task 9): write the note, then the migration with J-10 coverage.
- A card ratio choice that conflicts with G-01 tokens: record and pick the token, do not add a ratio.

## 14. Reporting
1. Technical report: routes, components, numbers taken, tests and results, section availability, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-07 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes.
