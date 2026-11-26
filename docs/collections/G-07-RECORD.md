# G-07 record: collections discovery on the web

Date: 25 Nov 2026. Branch `claude/track-g-07-collections-web`, cut from `main` `24e3fdf1`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-07-COLLECTIONS-WEB.md`. Numbers reserved: migration **0072**, seed **070**, contracts **0.141.0**.

## 1. Stop-and-explain: views for Trending (task 9), written before the migration

**Evidence.** `idea_views` (0044) is `(user_id NOT NULL, portfolio_image_id NOT NULL, viewed_at)` with primary key `(user_id, portfolio_image_id)`: one row per member per Ideas photo, overwritten on each view. It cannot count (a) a signed-out visitor (`user_id NOT NULL`), (b) a library or AI-concept design (no portfolio image), or (c) one view per person per day (the key has no day). Trending (07 section 4) needs all three.

**Options.**
| Option | For | Against |
|---|---|---|
| A. Widen `idea_views` (nullable user, add design and day) | One table | Changes a table Ideas reads for "recently viewed" and its primary key: a drop and rename of the key, which master plan rule 8 sends to the founder |
| B. New `design_views` (design, viewer key, day) | Leaves Ideas untouched; exact de-duplication by key | One more table, which J-10 must cover |
| C. Count from `analytics_events` | No new table | Events are first-party analytics with a retention and opt-out policy; ranking content from them mixes purposes, and the events table is not indexed for this |

**Chosen: B.** `design_views (design_id, viewer_key, day, user_id NULL)` with primary key `(design_id, viewer_key, day)`. `viewer_key` is `u:{user id}` for a member, or `a:{sha256 of a random session id}` for a visitor: a short-lived random id the browser makes (never the IP, never a fingerprint; section 8 of the prompt). `user_id` is kept only so J-10 deletes a member's rows. Rows older than 30 days are deleted by the trending job. No existing table changes.

## 2. Inspect first

- G-05 reads list items per collection; a node page is the **taxonomy collection** whose primary node is that node (`GET /collections?node=rooms/kitchen&kind=taxonomy`), and a child page is the same list with `node={child}`. Staff create one taxonomy collection per node in the G-06 console.
- Save: boards already take Studio designs (`library_design`) and Ideas photos (`idea`) through `POST /boards/:id/items`, which needs an `Idempotency-Key`; AI concepts cannot be saved to boards (`BOARD_ITEM_KIND_UNAVAILABLE`). The new save route reuses `BoardsService` and keeps those rules.
- Catalogue product links: collection items have no linked catalogue records yet (`room_redesign_products` belongs to member redesigns), so the detail page shows only "Find similar products" (002 spec 2.1).
- Homepage sections today: on a fresh staging set nothing is live yet (every node is draft after G-05), so every section is absent until staff publish nodes and collections (G-06) and content arrives (G-09). Featured needs homepage slots (G-25): always absent here. Trending needs real activity above the threshold: absent until then.
- `idea_views` cannot count collection views (section 1); `design_views` added.
- Card ratio: 07 asks for 4:5 on phones and 4:3 on desktop. G-01's tokens have `portrait` (4:5) and `landscape` (3:2; G-01 moved 4:3 to 3:2). The card uses `portrait`, then `landscape` from 768 px. No new ratio token.
- Event name: `filter_applied` already exists for professional discovery, so the collections event is `collection_filter_applied`.

## 3. What was built

- **Migration 0072** `design_views`; J-10 deletes a member's rows (deletion job and diff test).
- **Seed 070**: `collections.trending` (14 days, 20 activity, 8 items) and `collections.home_minimums` (07 section 4), all targets.
- **Contracts 0.141.0**: card `slug` and `chips`, numbered `page` and `page_count`, `CollectionsHome`, `DesignViewRequest`, `SaveToBoardRequest`/`Result`, `designSlug`, sitemap kinds `collections` and `designs`, events `collection_viewed`, `design_viewed`, `design_saved`, `collection_filter_applied`, `share_link_copied`, `site_nav_clicked` item `collections`.
- **API**: `GET /collections/home` (sections meeting their minimum only: Trending from J-54's ranking, Recently added, Editor's picks, Popular rooms by real views, Styles, Colour, Material tiles with real counts, Space saving, Luxury as the staff-tagged Luxe style, In season); `POST /collections/items/:id/views` (one per design, viewer and day; visitor key is a sha256 of a random session id); `POST /collections/items/:id/save` (member, web cookie, `collections.save`, idempotent; named board, new board, or the latest board, else "Saved designs"); numbered pages with 404 past the last page; card chips (room size with "Estimated", first live style); sitemap kinds `collections` (home, families, live nodes and editorial or seasonal collections at or above the thin-page rule) and `designs` (items that may be shown now), real `lastmod`, empty while the switch is off.
- **Worker J-54 `collections-trending`** (hourly, maintenance): ranks by distinct savers plus de-duplicated views in the window; writes nothing below the threshold or with too few items; prunes views older than 30 days.
- **Web**: `/collections`, `/collections/[family]`, `/collections/[family]/[node]`, `/collections/[family]/[node]/[child]`, `/collections/c/[slug]`, `/designs/[id]/[slug]` (and `/designs/[id]` 301 to it; an old slug 301s). `CollectionCard` (portrait then landscape, two chips, credit or "Made with AI", save as its own stop, one link), filters as a GET form (sub-collection, style, colour by name, material, room size, BHK on Homes, real projects only, hide AI images, sort), a disclosure below 1024 px and an always-open bar from 1024 px, numbered pages for unfiltered listings, "Show more" by cursor for filtered ones (`noindex, follow`, canonical to the unfiltered page), detail page with spec block (sizes "Estimated"), Save, Share (native sheet or copy), "Find similar products", similar designs, breadcrumb, `CollectionPage` with `ItemList` and `BreadcrumbList`, `CreativeWork` with `ImageObject` and the credit. Collections link in the header and footer, and the collections strip on the G-04 homepage, only while `design_collections` is on.
- **Absent on purpose**: Open in Studio and Create variation (G-12); budget filters (D-EC-0601); Featured (G-25); guides routes (no guide content).

## 4. Tests and checks

| Check | Result |
|---|---|
| `@tatva/api` `collections.e2e.test.ts` (G-05 cases plus: numbered pages differ, past the last page 404, card chips without price, home only with sections at their minimum and no Featured or Trending, views one per visitor per day with a hashed key, save signed out 401, to a new board, idempotent retry, to the latest board, sitemaps `collections` and `designs` with real paths and empty while off) | 17 passed |
| `route-coverage`, `rate-limit-coverage`, `settings-keys` | 135 passed |
| `@tatva/worker` `collections-trending.test.ts` (nothing below the threshold; ranking by views and saves; window and 30-day prune) | 2 passed |
| `@tatva/worker` `deletion-diff.test.ts` | design views erased by J-10; 1 failure **pre-existing** (`spatial_captures.updated_by_user_id`, SI-003) |
| `@tatva/db` migrator test | seed count 126, migration 0072 applied; 1 failure **pre-existing** (TB-2 seed 020) |
| `@tatva/contracts` vitest | 524 passed |
| `@tatva/web` vitest (full) | 1543 passed, 1 failed: `copy-lint` (5 em dashes in Spatial files, **pre-existing**) |
| New `collections.test.tsx` (card credit, AI chip and alt, no save for AI, no price; query string round trip and unknown values dropped; filtered views noindex with canonical; page 2 self-canonical; JSON-LD allow-list) | pass |
| `e2e/collections.spec.ts` (`AI_WORKSPACE_E2E=on`, 2 workers): browse home, family, node and child at 375, 768, 1280 and 1440 px with no sideways scroll; filters and sort in the query string, Back restores, no price; page 2 differs, page 9 is 404, a retired path 308s to its replacement; detail spec block, share copies the canonical address, old slug redirects, no Open in Studio; save signed out goes to sign-in with the return path; axe with no serious violations on home, node and detail | 11 passed |
| `front-door`, `site-editorial` (off list updated: Collections is live on the stub), `hosts`, `console-collections` | pass |
| `pnpm check` (full) | not run (shared machine) |

Screenshots: `docs/collections/G-07-shots/` (home, node listing with filters open, detail at 375, 768, 1280 px), from the production build against the stub API (images there are stand-ins or the missing-image frame).

Section availability today: on staging every node is draft (G-05), so the collections home shows nothing until staff publish nodes and taxonomy collections; Trending and Popular rooms stay absent until real saves and views pass their thresholds; Featured waits for G-25.

## 5. Gaps

- **Built (26 Nov 2026, gap pass):** "Show more" on a filtered listing adds the next page below the cards in place by the cursor (the address stays the first page; the link still works without script; focus moves to the first new card). Test: `apps/web/src/components/collections/collections.test.tsx` (written, not run in this pass).
- No guide routes (no guide content exists).
- **Built (26 Nov 2026, gap pass):** migration **0085** makes `collection_items_visible` require the photo's `display` variant, so an item whose picture is not processed yet is left out of pages, counts, the thin-page rule, home, Trending and the sitemap until J-12 makes it (the builder then shows such an item as "Hidden now", and the Expiry page lists it as hidden). Test: `apps/api/test/collections.e2e.test.ts` ("an item whose picture has no display variant yet...").
- Open in Studio and Create variation are left for G-12; save to project for G-10 and G-12.
