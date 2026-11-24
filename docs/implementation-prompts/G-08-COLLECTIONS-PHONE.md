# G-08: Collections on the phone

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-08-collections-phone` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-08` |
| Depends on | G-07 |
| Gate | none. Phone checks only on the founder's iPhone (TestFlight) and the low-end Android phone, never a laptop simulator |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed and one contracts minor bump (flag, events). No migration |
| Flags | `features.design_collections_app` (new, seeded off; registry id `design_collections_app`), and the public data still needs `features.design_collections` (G-05). Not the Boards flag `collections` (TD-06) |
| Docs to read | `docs/07_COLLECTIONS.md` sections 4 to 9, 12, 14, `docs/06_APPLICATION.md` sections 4, 7, 8, `docs/03_PRODUCT_ARCHITECTURE.md` sections 6.3, 6.5, `docs/04_DESIGN_SYSTEM.md` sections 10, 13, `docs/design-system/COMPONENT_INVENTORY.md` section 3, G-07 record, `docs/testing/TEST_STRATEGY.md` row G-07, G-08 |

## 1. Objective
Bring Collections to the phone: a Collections segment in the Ideas tab, family and node screens, filters in a bottom sheet, design detail with spec block, save, share sheet, deep links mirroring the web paths, and a 24 hour offline cache of the first page of each opened node. Same data, same honesty labels and same absent-when-empty rules as the web.

## 2. Inspect first
- Ideas tab: `apps/mobile/src/app/(tabs)/canvas.tsx` (title "Ideas"; uses `CanvasSegments` from `apps/mobile/src/components/boards/CanvasSegments.tsx`, `IdeasFeed`, `ProductsHome`, `MyBoards`), `apps/mobile/src/app/(tabs)/_layout.tsx` (five tabs; no sixth tab, D-EC-11).
- Feeds and tiles: `apps/mobile/src/components/canvas/MasonryGrid.tsx`, `masonry-layout.ts`, `placeholder.ts` (thumbhash), `apps/mobile/src/components/ideas/` (`FilterSheet.tsx`, `BandFilters.tsx`, `IdeaScreen.tsx`, `IdeaActionBar.tsx`), `apps/mobile/src/components/ImageViewer.tsx`, `ImageGrid.tsx`, `Overlays.tsx` (bottom sheet).
- Existing Studio feed screens: `apps/mobile/src/app/studio/` (`index.tsx`, `[id].tsx`, `category`, `search.tsx`) for overlap with Collections; record whether Collections replaces, links or sits beside them.
- Offline: `apps/mobile/src/lib/offline-cache.ts`; polling and network: `apps/mobile/src/lib/use-polling.ts`.
- Deep links: Expo Router config and how `tatva://` paths resolve today; the share sheet helper used by boards.
- Flags on the phone: how `GET /app/features` is read (`usePlanViewerEnabled` in `apps/mobile/src/lib/plans` is one example).
- Record: segment names today, any Lucide imports left after G-02 in these files, and the Studio overlap decision.

## 3. Dependencies and gates
- G-07 DONE (server routes and save path). If G-07 is skipped, skip this prompt and list it.
- "Open in Studio" stays absent until G-12 ships its phone part.
- If the founder has not had a TestFlight or Android build since the change, the phone walk is listed as pending in "What you need to do"; the prompt is PARTIAL until it is done.

## 4. Tasks
1. Ideas tab segments: add **Collections** to `CanvasSegments` when both flags are on (order: Collections, Ideas feed, Products, Boards, or as the founder's last recorded order; record it). Guests see Collections and Products.
2. Screens (Expo Router): `app/collections/index.tsx` (home sections with the same minimums as the web), `app/collections/[family]/index.tsx`, `app/collections/[family]/[node].tsx` (children as chips), `app/collections/c/[slug].tsx`, `app/designs/[id].tsx` (detail). Pushed screens, not tabs.
3. Card: phone `CollectionCard` using `MasonryGrid` tiles with the `portrait` 4:5 ratio, thumbhash placeholder, credit line or "Made with AI" chip, save icon button with a 44 by 44 target; home cards with photo count and BHK and type chips. No prices or ratings.
4. Filters in a bottom sheet reusing `FilterSheet.tsx` patterns: sub-collection, style, colour (swatches with names), material, room size, BHK and type, real projects only, hide AI images; sort Recommended, Newest, Most saved. Active filters show as removable chips under the title.
5. Detail: gallery with pinch to zoom (`ImageViewer.tsx`), home tours with room headings, spec block with value states and measurement labels, products with match labels, made by, similar designs, Save (board picker, as boards save today), Share (system share sheet with the canonical web URL).
6. Windowed infinite list using the signed cursor; pull to refresh; end-of-list line.
7. Offline: cache the first page of each opened node for 24 hours with `offline-cache.ts`; offline banner; save and share disabled with a reason offline.
8. Deep links: `tatva://collections/...` and `tatva://designs/{id}` mirror web paths; `https` web links open the app screen when installed (only if universal links are already configured; otherwise record).
9. Signed-out save: opens sign-in, returns to the detail and completes the save.
10. Events: same names as G-07 with platform `ios` or `android`.
11. Icons from the G-02 registry; primitives from the phone root components; follow G-01 radius and ratio tokens where the phone already reads them.

## 5. Front end
- Phone only. Five tabs unchanged. No hamburger.
- No placeholder buttons: Open in Studio absent; Save absent for items the server marks not savable.
- States: loading skeletons (existing presets), empty ("No designs match these filters." with Clear filters), error (`ErrorState` with reference code), offline banner, not set up (`NotSetUp` when the flag is off but a deep link arrives: "Not available").
- Accessibility: every tile announces title, source label and "Made with AI" when true; 44 pt targets; dynamic type up to the existing cap.

## 6. Back end and database
- No new routes; uses G-05 reads and the G-07 save route. One seed for `features.design_collections_app` off, one registry entry.
- No new tables; no deletion change.

## 7. AI
None.

## 8. Security and privacy
- Cache stores only public collection data; nothing member-private is cached by this feature.
- Share uses the public canonical URL; no tokens.

## 9. Errors and edge cases
- Flag turned off while the app is open: next navigation shows "Not available".
- Item removed while cached offline: tapping it online shows "No longer available".
- Very long titles: two lines with ellipsis; full title on detail.
- Low-end Android: images load thumb variant first; only visible tiles fetch larger variants.
- Rotation on tablet: grid columns follow the existing tablet rules.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/mobile test`: segment visibility by flags and role; card labels; filter sheet to query and back; detail spec block hides empty fields; offline cache expiry at 24 hours (fake timers); signed-out save return path; deep link route resolution.
- `pnpm --filter @tatva/contracts test`: flag registry and events.
- No simulator runs. Phone behaviour is checked by the founder walk.

## 11. Acceptance
Done when:
1. With both flags on, the Collections segment, family, node, filters, detail, save and share work in unit tests against fixtures.
2. Labels match the web (credit, "Made with AI", measurement labels, match labels).
3. Offline first page of an opened node shows for 24 hours with the banner.
4. Founder phone walk completed on the iPhone (TestFlight) and the low-end Android phone, after a build the founder asks for:
   1. Open Ideas, tap Collections.
   2. Open Rooms, then Kitchen, then a child chip such as L-shaped.
   3. Open filters, choose a style and a colour, apply; check the chips show and results change; clear filters.
   4. Open a design; pinch the photo; scroll to the spec block; check labels say "Estimated" where sizes show.
   5. Save it to a board; open Boards and check it is there.
   6. Share it; check the link opens the same design on the web.
   7. Turn on aeroplane mode; reopen the same node; check the first page and the offline banner show.
   8. On Android, scroll a long listing and report any stutter.

## 12. Out of scope
Web (G-07); content (G-09); Open in Studio on phone (G-12); a Projects tab (needs a D-EC-11 change); expo-image migration (G-01 follow-up).

## 13. Stop-and-explain points
- If Collections should replace the existing phone Studio feed screens, stop and write the options; do not delete screens in this prompt.

## 14. Reporting
1. Technical report: screens, files, numbers taken, tests and results, phone walk status.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`, including the walk steps under "What you need to do".
3. Update the G-08 row in `docs/implementation-prompts/00_RUN_ORDER.md` (PARTIAL until the walk is done).
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes. No EAS build or update unless the founder asks.
