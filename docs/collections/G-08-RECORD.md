# G-08 record: Collections on the phone

Date: 25 Nov 2026. Branch `claude/track-g-08-collections-phone`, cut from `main` `75410f5a`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-08-COLLECTIONS-PHONE.md`. Numbers taken: seed **071**, contracts **0.142.0**; no migration.

## 1. Inspect first

- Ideas tab (`app/(tabs)/canvas.tsx`): segments Ideas, Products, Boards (`CanvasSegments`), shown by `features.canvas`, `catalogue` and `features.boards`; five tabs unchanged (D-EC-11).
- Phone flags come from `GET /app/features` (`useFeatures`, `featureState`). Collections needs `design_collections_app` and `design_collections` both on (the Boards flag `collections` is unrelated, TD-06).
- Studio feed screens (`app/studio/`): **Collections sits beside them** (they are the Studio feed of Ideas photos and library designs; Collections is curated lists by node). Nothing replaced or deleted, so no stop point.
- Board saving: `useSaveToBoard` (C-04 board sheet) already takes library designs and Ideas photos, sends a guest to sign-in and back to `returnTo`, and refuses offline. Reused; AI concepts cannot be saved to boards, so they have no Save.
- Images: collections cards carry a `files` id only; the phone loads them through the web's stable image route (`EXPO_PUBLIC_PUBLIC_WEB_URL` + `/images/{id}/thumb`, `display` on the detail). With no web origin set, no image is drawn.
- Deep links: Expo Router maps `tatva://collections/...` and `tatva://designs/...` to the new files. Universal `https` links are **not configured** in the app config (no associated domains or Android intent filters for the web host), so a web address opens the browser, not the app: recorded, not built here.
- Lucide: none in the touched files (G-02 removed them). Segment order recorded: Collections, Ideas, Products, Boards (no founder order on record); the tab still opens on Ideas.

## 2. What was built

- Contracts 0.142.0: flag `design_collections_app` (requires `design_collections`), `CollectionItemCard.portfolio_image_id` (what a board saves for a professional's design; API and web updated), `ScreenId` accepts `COL-nn`.
- Seed 071: `features.design_collections_app` off (on in local and staging by the registry).
- Phone: `lib/collections.ts` (switch check, query to filters and back, chips, labels, save target, image addresses, reads, first-page offline cache); components `CollectionTile` (portrait 4:5 on the shared `IdeaTile`, thumb first, "Made with AI" tag and spoken name, save with its 44 point target), `CollectionList` (children as chips, removable active filter chips, Filters bottom sheet with sub-collection, style, colour by name, material, room size, real projects only, hide AI images, sort; masonry list on the signed cursor with the end line; offline first page with the banner line), `CollectionsHomeView` (families and the sections the server returns), `DesignScreen` (photo with the pinch-to-zoom viewer, title, credit or "Made with AI", Save through the board sheet, Share through the system sheet with the web address, spec block with sizes "Estimated", "Find similar products", similar designs; "No longer available" for a removed item); `CollectionsGate` ("Not available" when a deep link arrives while off). Routes `collections/index`, `collections/[family]/index`, `collections/[family]/[node]`, `collections/c/[slug]`, `designs/[...path]` (both `/designs/{id}` and the web's `/designs/{id}/{slug}`). Ideas tab gains the Collections segment. Screen ids COL-01 to COL-05; events `collection_viewed`, `design_viewed`, `collection_filter_applied`, `share_link_copied` (platform from the app).

## 3. Gaps

- Pull to refresh on the listing: BUILT in the gaps pass (the masonry grid takes an optional `onRefresh`; the collection listing reloads its first page). Test: `MasonryGrid.test.tsx`. Reaches phones with the next build.
- Home cards with photo count and BHK and type chips: collections items are single images today (no home tours yet), so the counts are not drawn.
- Products with match labels: no product is linked to a collection item yet, so only "Find similar products".
- Universal links from the web host: not configured in the app.
- **Founder phone walk not done** (needs a build the founder asks for): the prompt stays PARTIAL until then.

## 4. Tests and checks

| Check | Result |
|---|---|
| `@tatva/mobile` jest (full, 2 workers) | 143 suites, 2472 tests passed |
| New `components/collections/collections.test.tsx` (both switches, never the Boards flag; tile spoken labels; save targets and no save for AI; filters to query and back with unknown values dropped; removable chips; first page cached and shown offline, later pages never cached, gone after 24 hours; deep link paths; detail spec with "Estimated", credit, Save to the board sheet with the return path, no Open in Studio; AI concept with "Made with AI", no Save and no empty spec; "No longer available") | 10 passed |
| `screen-ids.test.tsx` (COL-01 to COL-05 mapped and canonical) | pass |
| Mobile typecheck and ESLint on touched files | pass |
| `@tatva/contracts` vitest | 524 passed |
| API and web typecheck (card field added) | pass |
| Simulator | **not run** (house rule: phone checks on the founder's iPhone and Android phone only) |

## 5. Founder phone walk (pending)

Needs a TestFlight and Android build the founder asks for, with `design_collections`, `design_collections_app` on (staging default) and at least one live node with a taxonomy collection:
1. Open Ideas, tap Collections.
2. Open Rooms, then Kitchen, then a child chip such as L-shaped.
3. Open Filters, choose a style and a colour, apply; check the chips show and results change; clear filters.
4. Open a design; pinch the photo; scroll to the spec block; check sizes say "Estimated".
5. Save it to a board; open Boards and check it is there.
6. Share it; check the link opens the same design on the web.
7. Turn on aeroplane mode; reopen the same node; check the first page and the offline line show.
8. On Android, scroll a long listing and report any stutter.
