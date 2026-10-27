# Phase MB-4 (Ideas visual discovery feed): implementation record

Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/05_VISUAL_DISCOVERY_FEED_PROMPT.md`. Branch `mb-4-ideas-feed`, stacked on `mb-3-boards`, containing `main` at `47ab6fc` (P11 6.3); not merged, not pushed. Decisions `D-MB4-01` to `D-MB4-17`. OD-01 default (a): Ideas shows portfolio photos only.

## Scope

The Ideas feed (C-01) in the Canvas tab, the idea detail (C-02) at `/ideas/{id}`, and Ideas tagging on P-14 (Show in Ideas, up to two styles, room per photo), all behind `features.canvas` (off by default). Eligibility lives in one SQL view, `ideas`. Published order only: no saves, views or personal signals. Search (`POST /ideas/search`), related ideas and staff exclusion routes are later phases (MB-5, MB-6, AM-029).

| Task | What | Status |
|---|---|---|
| T01 | Inspection: MB-2 public image rule, MB-3 Canvas tab rule, discovery cursor, rate limit service, strict clients | DONE |
| T02, T03 | `0017_ideas.sql`, seed `010_mb4_ideas.sql`, Drizzle mirror, view and constraint tests | DONE `0f3ffdd` |
| T04 | Contracts 0.26.0 to 0.27.0 (`IdeasQuery`, `IdeaList`, `IdeaDetail`, `StyleList`, `PortfolioIdeasTags`, three errors), OpenAPI regenerated, changelog | DONE `1954054`, detail ids `12cbbc6` |
| T05 to T07 | Ideas module (`GET /ideas`, `GET /ideas/{id}`), `GET /taxonomy/styles`, portfolio tagging write path and `GET .../ideas-tags`, `search_text` upkeep; e2e eligibility sweep cases 1 to 21 | DONE `ea16ef5`, `5ab2044` |
| T08, T14, T15 | Load seed (10,000 professionals), run script, plans, metrics SQL; local numbers in `infra/load/README.md` | DONE `2175980` |
| T09 to T12 | Mobile data layer `lib/ideas.ts`, C-01 `IdeasFeed`, C-02 `IdeaScreen` and route, P-14 `IdeasTagging` | DONE `1ca6005` |
| T13 | Screen tests (`lib/ideas-screens.test.tsx`, 28 tests) and flag-off regression | DONE `1ca6005` |
| T16 | Maestro `ideas-browse.yaml`, `portfolio-tag.yaml` | WRITTEN, `maestro check-syntax` OK, not run (no simulator, founder rule) `1ca6005` |
| T17 | Staging deploy, flag on staging, TestFlight build | NOT RUN: branch not merged, staging deploys from `main` only (D-RW-14), W1 gate (D-MB4-16). Walk script: `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-4-TEST-SCRIPT.md` |
| T18 | This record, decisions, 21/14 and 21/08 notes | DONE |

## Migration and seed

- `0017_ideas.sql`: enum `style_status`; `styles` (slug, name, descriptor, status, sort order, replacement, taxonomy versions); `portfolio_project_styles` with the trigger `portfolio_styles_max2`; `portfolio_projects.show_in_ideas` (default true) and `search_text` with a trigram index; `portfolio_images.room_type`, `ideas_excluded_at`, `ideas_excluded_by`; view `ideas` with `is_main` and `pro_newest`; grants.
- `010_mb4_ideas.sql`: five `draft` styles with descriptors; `ideas.feed` (`page_size` 20, `prefetch_screens` 2, `thin_supply_min_per_room` 6); rate keys `ideas_guest_per_ip_min` 60, `ideas_member_per_min` 300, `ideas_detail_per_min` 120.

## Routes (Ideas routes answer 404 while `features.canvas` is off)

`GET /ideas` (optional session; `room`, `style`, `category`, `locality`, `pairs_only`, `cursor`, `limit` 20 max 50), `GET /ideas/{id}`, `GET /taxonomy/styles` (public, 60 s cache), `GET /professionals/me/portfolio-projects/{id}/ideas-tags`. `PATCH` project gains `style_ids` and `show_in_ideas`; `PATCH` image gains `room_type`.

## App

- `app/(tabs)/canvas.tsx`: the Ideas segment renders `IdeasFeed`; as a windowed list it is the screen's one list, so the title and segment control ride in its header.
- `app/ideas/[id].tsx` and `components/ideas/IdeaScreen.tsx` (C-02); `components/ideas/IdeasFeed.tsx` (C-01); `components/ideas/IdeasTagging.tsx` (P-14, in the Details step); `components/ideas/copy.ts` (PROPOSED strings marked).
- MB-1 kit reused: `MasonryGrid` (FlatList), `IdeaTile` (`onSave` now optional), `FilterChips`, `PaletteStrip`, `ImageViewer`, MB-3 `useSaveToBoard`. React Native `Image` with the thumbhash placeholder; no `expo-image` (needs an EAS build).

## Local performance (not staging)

Apple M1, PostgreSQL 16.14, one API process, 34,786 eligible photos from 10,000 professionals. p95: 1 client page 1 134 ms, page 5 137 ms, room 116 ms, detail 120 ms; 5 clients 223, 222, 198, 180 ms; 10 clients 348, 358, 301, 308 ms; 20 clients 820, 853, 814, 813 ms; 0 errors. Budget 500 ms met to 10 clients, missed at 20 (D-MB4-14). Page weight on the seed: 20 `w400` tiles 632,433 bytes plus 19,280 bytes of JSON. M-07: 40 distinct professionals in the first 40 tiles. M-10 not meaningful on a seed. p50 was not recorded by the run script.

## Supply

Staging had 0 verified professionals at MB-0 (26 Oct 2026); the feed there shows only the thin-supply notice until the walk script's supply step is done.

## TestFlight walk

Pending merge and W1.
