# Track C Part 2 (TC-2): one feed, curation console and Studio search

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-2/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC2-PLAN.md` |
| Branch | `track-c/tc2-one-feed` in `/Volumes/Crucial/Tatva/.wt-track-c` (created in TC2.1) |
| Numbers | Migration `0028`; seed `021` released; contracts at merge (0.41.0 or 0.42.0) |
| Decisions | D-TC-09 to D-TC-21 |

## For phase TC2.0 (3 Nov 2026)

- Plan only; no application code. Read `main` at `c3be80f` (no commits since the Phase 0 re-audit).
- Plan written: `phases/TC2-PLAN.md` (16 sections, tasks T01 to T17, walk outline TC2-01 to TC2-18).
- Decisions D-TC-09 to D-TC-21 added. D-TC-12 changed from the 02 draft: a photo-id filter cannot pass the `ideas` view's window functions, so the plan splits the view (D-TC-21, `ideas_eligible`) instead of over-fetching on it.
- Local check of the speed fix in the `tatva_load` database (34,935 eligible ideas, 2,000 synthetic designs, one transaction, rolled back; single client, median of 5 runs; not the 20-client p95): today's Studio page 179 ms; with the split view 3.4 ms; with a category and a room filter 59 ms. The split view returned the same 34,935 ideas as the old view.
- Seed 021 released (no new setting needed); migration 0028 kept.
- New backlog row C-BL-02: the one feed inherits the Ideas feed's speed at 20 clients.
- Open: TC2-Q1 (one feed), TC2-Q2 (founder's staff sign-in for console walk steps), TC2-Q3 (category names), and keeping the new "Message {maker}" action on ST-02.

## For phase TC2.1 (3 Nov 2026)

- Worktree `/Volumes/Crucial/Tatva/.wt-track-c` on branch `track-c/tc2-one-feed`, cut from `main` at `6a26449`.
- Tests first. `studio.e2e.test.ts` gains three cases: 13, a page fills past designs whose photos left Ideas;
  14, each design's photo equals the Ideas detail field for field, `is_main` included; 15, a photo leaving
  Ideas drops its design from the feed, detail (404) and related at once. `migrator.test.ts`: `0028` in
  the list and a 0028 block (the `ideas` columns unchanged and built on `ideas_eligible`, both views hold
  the same photos, role grants, the search text function, the trigram index). The five 0028 cases failed
  before the migration existed.
- Migration `0028_studio_search_and_speed.sql` (D-TC-20, D-TC-21): view `ideas_eligible` (the 0021
  eligibility query, copied verbatim), `ideas` rebuilt over it with the same 16 columns and windows,
  `studio_search_text(uuid)`, a backfill of `studio_designs.search_text`, and the GIN trigram index. The
  search half was planned for TC2.3 (T09); it lands here so one migration serves the Part, as TC2.1
  step 3 allows. Seed 021 is not used.
- `studio.query.ts` (D-TC-12): candidates come from `studio_designs` with an `EXISTS` on
  `ideas_eligible`; the page is cut on the design keyset; `is_main` and `pro_newest` are computed for the
  page rows only; the photo is read by a LATERAL lookup with `LIMIT 1`. `studio.service.ts` unchanged.
- Tests: db `migrator.test.ts` 86 passed (81 plus 5); api, every file that reads Ideas, the Studio, boards,
  discovery or design (16 files) 241 passed, Studio 15 of 15; api and db typecheck clean; eslint and
  prettier clean on the touched files.
- Load, local (Apple M1, PostgreSQL 16, one API process; throwaway `tatva_tc2load`, 34,785 eligible
  ideas, 2,000 designs; dropped afterwards). At 20 clients for 60 s: page 1 p50 117, p95 168 ms; page 2
  p95 162 ms; category p95 207 ms; detail p50 159, p95 221 ms; 0 errors. Before (TC1.2, same method):
  page 1 p95 1,882 ms, detail 2,566 ms. A first run showed the detail at 590 ms p95; the LATERAL lookup
  fixed it (the detail query from 118 ms to 1.7 ms). New plan `infra/load/explain-studio-tc2.txt`;
  `infra/load/README.md` updated; backlog C-BL-01 closed.
- Not pushed. Next: TC2.2, the one-feed route.

## For phase TC2.2 (3 Nov 2026)

- New route `GET /api/v1/canvas/feed` (D-TC-09) in a new module `apps/api/src/modules/canvas`
  (controller, service, module; appended to `FEATURE_MODULES` after `StudioModule`). Optional auth;
  member bucket `L-CANVAS` (the `ideas_member_per_min` setting) and guest per-IP bucket `L-CANVAS-G`
  (`ideas_guest_per_ip_min`); 404 unless `features.canvas` and `features.studio` are on.
- Replace rule (D-TC-10): `IdeasService.list` is now a thin wrapper over a shared `feedPage(actor,
  query, { scope, studioCategory })`; `GET /ideas` calls it with scope `ideas` and no Studio category,
  so its SQL, cursor hash and response are as before. The Canvas route calls it with scope `canvas`,
  then `StudioService.withDesigns` reads published designs for the page's photo ids in one query
  (`designsForPhotosQuery`) and swaps each match in place.
- `studio_category` (D-TC-11): an optional `studioCategory` on `IdeaFilters` adds an `EXISTS` on a
  published `idea` design in that active category; only the Canvas route sets it; it is in the cursor
  hash; an unknown or inactive slug is 400 `VALIDATION_FAILED` on `studio_category`
  (`StudioService.assertCategory`, now shared with `GET /studio/designs`).
- Contracts (`packages/contracts/src/canvas-feed.ts`, new): `CanvasFeedQuery`, `CanvasFeedItem`,
  `CanvasFeedList`; OpenAPI `registerCanvasFeed`; regenerated document (stable on a second run).
  The board editor's `canvas.ts` is untouched (a first write to that name was restored from git before
  any commit). `CreateConversation.origin` and `enquiry_created.origin` accept `studio_design`
  (D-TC-16). CHANGELOG under "Unreleased (track C, part 2)".
- Tests: new `canvas-feed.e2e.test.ts` (9): same photos and order as `GET /ideas` at limits 2, 3 and 20
  with designs in place and no photo twice; `GET /ideas` data equals the feed read back; Studio
  category filter and its refusals; nine ineligibility reasons hide photo and design; a hidden design
  shows its plain photo; cursor scopes, forgery and changed filters refused; blocks both ways; both
  switches; one `idea_impression` per page. With the module removed, 8 of 9 fail. Conversations: a new
  case for `studio_design`. Route coverage gains the route (195). Results: the API files that read
  Ideas, Studio, boards, discovery, design, conversations and analytics (27 files) 319 passed;
  contracts 102 passed; typecheck, eslint and prettier clean.
- Not pushed. Next: TC2.3, Studio search.

## For phase TC2.3 (3 Nov 2026)

- `POST /api/v1/studio/search` (ST-03, D-TC-13) in `StudioController`: optional auth; member bucket
  `L-STUDIO-S` (`ideas_search_member_per_min`) and guest per-IP `L-STUDIO-SG`
  (`ideas_search_guest_per_min`), the Ideas search limits in their own buckets; 404 while
  `features.studio` is off.
- `StudioService.search`: MB-5's dictionary (`IdeasSearchService.loadDictionary`, now shared) folds
  room, style, trade and area words into chips and filters; material and other tag chips join the text,
  as in Ideas search; the rest is matched with `<%` and scored by `word_similarity` against
  `studio_designs.search_text` (`studioSearchQuery`, built on the same candidates and per-row photo
  lookup as TC2.1). Order: score, then newest, then id. Cursor scope `studio_search`, bound to the folded
  filters and the text. Thresholds and the statement timeout come from `ideas.search`; a timeout is 503
  `SERVICE_UNAVAILABLE` with `Retry-After: 5` (`IdeasSearchService.read`, now shared). An optional Studio
  category filter (`filters.category`) is checked like the feed's. Server event `studio_search_results`
  (`result_count`, `chip_count`) on the first page only.
- Search text: built only by `studio_search_text(uuid)` (0028). The staging seed now uses it after each
  insert (`sample-content/studio.ts`); curation (TC2.4) will call it on every write. Seed 021 stays
  released: no separate `studio.search` setting.
- Contracts: `StudioSearchFilters`, `StudioSearchBody`, `StudioSearchResult`; OpenAPI path; event
  registered (props, entity, actor); CHANGELOG under "Unreleased (track C, part 2)".
- Tests: new `studio-search.e2e.test.ts` (12): the builder; a caption word and a misspelling; project and
  category words; room chip and material chip folding; only published and eligible designs; cursor pages
  and a refused cursor for other text; no text in a URL or the event, one event per search; phone
  numbers, too short and too long refused; blocks; a forced timeout (the designs table locked) answers 503
  with Retry-After; guest per-IP limit; the switch. 10 of 12 failed before the route existed. Seed: a new
  case that every seed design's text equals the builder's (failed before the seed change). Three first
  expectations were wrong and were corrected (material words become chips; "modular" is a trade word, so
  it filters by trade as MB-5 does). Results: db 92 passed; contracts 102 passed; API files that read
  Ideas, Studio, boards, discovery, design, conversations and analytics (29 files) 336 passed; typecheck,
  eslint and prettier clean; OpenAPI stable on a second run.
- Not pushed. Next: TC2.4, the curation console.


## For phase TC2.4: curation API and console pages (3 Nov 2026)

Decisions: D-TC-14 as planned, plus D-TC-22 (page numbers, not cursors, in the console lists),
D-TC-23 (admin routes stay open while `features.studio` is off), D-TC-24 (curation states and the
publish and retire rules), D-TC-25 (who renames a live category). All REVIEW.

Routes (admin realm, `apps/api/src/modules/admin-content/studio-admin.controller.ts` and
`studio-admin.service.ts`, registered in `AdminContentModule`):

| Method and path | Roles | Reason |
|---|---|---|
| GET `/admin/studio/designs?status&category&page` | ops, support, super_admin | none |
| GET `/admin/studio/candidates?room&page` | ops, support, super_admin | none |
| POST `/admin/studio/designs` | ops, super_admin | R |
| PATCH `/admin/studio/designs/:id` | ops, super_admin | R |
| POST `/admin/studio/designs/:id/publish` | ops, super_admin | C1 |
| POST `/admin/studio/designs/:id/hide` | ops, super_admin | C2 |
| GET `/admin/studio/categories` | ops, support, super_admin | none |
| POST `/admin/studio/categories` | ops, super_admin | R |
| PATCH `/admin/studio/categories/:id` | ops, super_admin (live rename: super_admin) | R |
| POST `/admin/studio/categories/:id/publish` | super_admin | C1 |
| POST `/admin/studio/categories/:id/retire` | super_admin | C2 |

- Every write is one transaction with one `audit_log` row (`studio.design.create`, `.update`, `.publish`,
  `.hide`; `studio.category.create`, `.update`, `.publish`, `.retire`) carrying the reason. Titles and
  names are redacted by the existing audit rule; category, status and order are kept.
- Every design write rebuilds `search_text` with `studio_search_text(id)`; a category rename rebuilds it
  for every design in the category.
- Publish sets `published_at` only the first time. The category row is share-locked during a publish so
  a retire cannot pass between the check and the write.
- Error codes added: `STUDIO_IDEA_NOT_ELIGIBLE` 422, `STUDIO_DESIGN_EXISTS` 409,
  `STUDIO_CATEGORY_NOT_FOUND` 404, `STUDIO_CATEGORY_EXISTS` 409, `STUDIO_CATEGORY_NOT_ACTIVE` 409,
  `STUDIO_CATEGORY_IN_USE` 409. A malformed id answers the matching not-found code.
- Contracts: the admin shapes in `studio.ts`; the eleven paths in `openapi/studio-admin.ts` (the MB-6
  styles routes were never documented; these are); route coverage +11.

Pages (`apps/web/src/app/console/(app)/studio/`):

- `page.tsx`: one page, three views by `?view=`: **Designs** (status tabs with counts, Edit, Publish,
  Hide; "Photo left Ideas" or "Category not published" in place of Publish when it cannot go live),
  **Add from Ideas** ("Make a design" with title, summary prefilled from the caption, category
  suggested by room), **Categories** ("Add category", Edit with the room picker and order, Publish,
  Retire; Retire is blocked with a line while published designs use it).
- `columns.tsx`, `StudioDialogs.tsx`, `studio.module.css`, `loading.tsx`; `src/lib/studio-model.ts` for
  labels and the server-answer lines (no raw codes shown).
- Navigation: "Studio" in Platform after Styles, for Operations and Support (Support reads, no actions).

Tests:

- API `studio-admin.e2e.test.ts` (15): access by role and reason, open while the switch is off,
  candidates, create and the refusals, publish seen at once in `/studio/designs`, `/canvas/feed`,
  search and detail, edit rebuilding search, hide gone at once and re-publish keeping its place,
  ineligible photo, list counts, categories create, publish, live rename, reorder, retire refused then
  allowed. All 15 failed before the routes existed. No design in the file is written with SQL.
- Web unit `studio-screens.test.tsx` (13), and the Support rail test updated for the new entry.
- Playwright `e2e/studio.spec.ts` (7 tests, desktop and phone, 14 runs) over new stub fixtures; a refused
  publish shows the line, never the code.
- Shared guards updated: route coverage (+11 routes), the admin role matrix count (55 to 66; its 401,
  403 and CSRF sweeps now include the new routes and pass), the Support rail test, contract paths.
- Results: 12 API files (Studio, Studio search, canvas feed, MB-6 content, Ideas, Ideas search,
  conversations, admin taxonomy, route coverage, role matrix, audit coverage, curation) 136 passed;
  contracts 102 passed; web unit 276 passed; Playwright Studio 14 runs and MB-6 content specs passed;
  API and web typecheck, eslint, token lint and prettier clean; OpenAPI stable on a second run.
- Not pushed. Next: TC2.5, the app.

## For phase TC2.5: the app (4 Nov 2026)

Decisions: D-TC-26 (ST-03 is a thin new screen), D-TC-27 (C-01 waits for the Studio switch before
its first page), D-TC-28 (one design tile builder and its spoken name), D-TC-29 (the search event and
two new `from` values). All REVIEW.

- **C-01 one feed** (`components/ideas/IdeasFeed.tsx`, new `lib/canvas-feed.ts`): while
  `GET /studio/status` says on, the feed and a filters-only search read `GET /canvas/feed`; a text
  search still reads `POST /ideas/search`. The page is split into the photo list (so "no photo twice"
  keeps using the existing photo-id de-duplication) and a map of designs by photo id; a design tile
  opens `/studio/{id}`, an idea tile `/ideas/{id}`. A "Studio categories" chip group (one at a time,
  tap again to clear) follows the room and style chips and sends `studio_category`. The plain first
  page is cached as `canvas:first`. With the switch off the feed reads `GET /ideas` exactly as before
  and draws no Studio chips. The first page waits until the switch answers or its read fails
  (`useStudioStatus().settled`), so one launch reads one feed.
- **ST-01** (`StudioFeed.tsx`): the unfiltered first page is cached as `studio:first` and shown
  offline with "Last updated {time}" and no next page; a search row opens `/studio/search`.
- **ST-02** (`StudioDesignScreen.tsx`): the maker's public profile is read as C-02 reads it; the maker
  card shows the checks and month and opens the facts sheet (H-33) and the ordering sheet;
  "Message {first}" opens M-03 through the shared message action with `?from=studio&design={id}`
  (a guest signs in first, a professional is offered the role switch, the maker sees no button).
- **M-03** (`app/messages/new/[slug].tsx`, `EnquiryScreen.tsx`): `from=studio&design={uuid}` is
  accepted (ids only); the offered first line names the design's project, read by id; the enquiry
  sends `origin: 'studio_design'`.
- **ST-03** (new `app/studio/search.tsx`, `components/studio/StudioSearchScreen.tsx`): field with
  Cancel, Studio category chips, hint, results with the count line, the understood chips and the
  designs in the masonry with their own pages, no results with Clear, error with Try again, offline
  "Connect to search.". The Ideas refusals and copy apply. Screen id `studio/search: ST-03`.
- **Tiles** (`components/studio/DesignTile.tsx`, `IdeaTile` gains an optional `name`): every design
  tile reads "{title}, by {maker}" plus ", sample" for a seed design. `shortName` moved to its own
  file (re-exported from `IdeasFeed.tsx`) to avoid a circular import.
- **Contracts**: client event `studio_search_submitted`; `studio_design_opened.from` adds `canvas`
  and `search`; registry test updated.
- **Tests**: new `lib/tc2-app.test.tsx` (22) covering every state above, written first; the run
  before the code failed on the missing modules. Two first expectations were wrong and were
  corrected (the month reads "Oct 2026"; masonry order is by column, so the test checks each tile by
  name). One test found the double feed read that D-TC-27 fixes.
- **Results** (5 Nov 2026, `pnpm check` alone, 40 of 40 tasks, about 10 minutes): api 958, web 276,
  worker 104, core 208, contracts 102, db 109, ai 12, design 31, storage 6, tokens 4, mobile 1,825
  (92 suites), scripts 22, all passing. Against main at the start of the Part: mobile +22 (this
  phase); api +40, web +13 and db +6 from TC2.1 to TC2.4. Earlier full runs on 4 and 5 Nov failed
  only on time-outs while another worktree's check ran at the same time, or after the SSD dropped
  out and stopped the local Postgres and SeaweedFS; every failing suite passed alone, and the one
  test still failing alone under load (`pro-profile.test.tsx` P-07 onboarding) fails the same way on
  main and passes on a quiet machine.

## For phase TC2.6: merge, deploy, update and the walk (5 Nov 2026)

- **Rebase** on main `97d07e6` (TB-2 merged first). Two conflicts, both shared lists, both sides kept:
  `packages/db/src/migrator.test.ts` (the TB-2 seed 020 tests and the 0028 tests) and
  `packages/contracts/CHANGELOG.md`. The migration list stays 0001 to 0026 then 0028 (0027 released by
  TB-2); the settings count stays 61 (TC-2 adds no setting, seed 021 released).
- **Contracts 0.42.0** (`40d8804`, D-TC-20): TB-2 took 0.41.0; the "Unreleased (track C, part 2)" entry
  became 0.42.0. OpenAPI regenerated with no change.
- **Check after the rebase:** `pnpm check` alone; the only failures were three app suites timing out
  under load (`a3-boards`, `portfolio-editor`, `verification-screens`, 20 s limit, load average about
  14), which then passed alone (186 tests), and the API tests and app lint stopped when the run ended,
  which then passed alone (API 1,004 tests in 96 files; app lint clean; scripts 22). Counts in that run:
  core 208, storage 6, tokens 4, contracts 112, ai 33, design 31, web 276, db 114, worker 110, mobile
  1,875 in 94 suites (with TB-2's).
- **Merge:** `373a2ac` (`--no-ff`, main checkout on `main`), pushed. The CI runs on `373a2ac` and on
  Track B's `dc115a8` were cancelled by newer pushes; the run on `dc115a8` showed the secret scan failing
  on `infra/load/explain-studio-tc2.txt:125`, a Postgres plan line "Cache Key: <column>", because the
  EXPLAIN allowlist in `.gitleaks.toml` allowed no digits in the file name. Fixed forward in `fa71e49`
  (`explain-[a-z0-9-]+\.txt`). CI run 42073572375 on `fa71e49` green (lint, typecheck, test, build;
  web smoke; AI evaluation; secret scan; workflows); images run 42073572312 green.
- **Staging:** deployed after Track B's smoke (TB2.5 recorded it passed in `dab3e0b`). api, worker, web,
  edge and edge-admin SUCCESS on `fa71e49`; migration 0028 applied by the api deploy of 22:35 IST
  (`applied: 0028`); no seed 021; `/healthz` 200. The seed designs' `search_text` is filled by 0028
  itself, so no rebuild was needed.
- **Smoke** (guest, then test number 9000000004 signed in once; code and token never printed): three
  pages of `GET /canvas/feed` gave 13 idea tiles and 47 design tiles with no photo twice;
  `studio_category=living-rooms` returned 20 items, all designs of that category; `/studio/designs`
  200; a design's detail 200; `POST /studio/search` with a word from a design's title found it (10
  results); six digits 400 `VALIDATION_FAILED`; `GET /ideas` keeps its shape (`data`, `meta`,
  `next_cursor`, no `kind`); `/admin/studio/designs` 401 without a staff session and 401 with a member
  session; sign out 204. No staff account created; console checks on staging wait for TC2-Q2.
- **Found in the smoke, backlog C-BL-03:** "pooja" and "mandir" find no design on staging. Search turns
  them into the room chip "Pooja room" and filters on the photo's room, and the three pooja corner
  samples are tagged as living rooms. The Studio category is not used as a room. Walk step F-010 uses
  "kitchen" (8 results) instead. A fix (a room chip also matching a design in the matching Studio
  category, or retagging the samples) is a product choice for a later Part.
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `fa71e49`: update group
  `73d86913-8da7-47d1-95ed-ea874b7bc1c4`. No simulator.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC2.md`, 18 steps (F-001 to F-018), steps F-015 to
  F-017 marked "Needs your staff sign-in", and the tracker page "Tatva one feed walk",
  https://claude.ai/artifact/NPYBkoc3RSMhMXwJ2CX11L (db, user, assets), which passed the probe mark
  round trip (written, listed, deleted).
- **Done:** main and staging carry TC-2, CI green, smoke passed, update `73d86913` and the walk link
  recorded. Next: TC2.7 records, then the founder's walk.

## For phase TC2.7: records and hand-back (5 Nov 2026)

- `docs/development-phases.md`: row "One feed, curation and Studio search (Track C, TC-2)".
- `TATVA-DOCS/17-BUILD-ROADMAP/05-STATUS-AND-SEQUENCE.md`: TC-2 row, READY FOR FOUNDER WALK, merge
  `373a2ac`, update `73d86913`.
- `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/07-TRACK-C-COMMUNITY.md`: C13, C14 and C25 now work, C21's
  facts sheet works, C27 measured locally; TC-2 marked done with what TC-3 and TC-4 inherit.
- `backlog/TRACK-C.md`: C-BL-01 stays closed (TC2.1: page 1 p95 168 ms, detail 221 ms at 20 clients
  locally); C-BL-02 stays open (the one feed at 820 ms); C-BL-03 added (the "pooja" search).
- `RESERVATIONS.md`: 0028 and 0.42.0 MERGED in `373a2ac`; seed 021 released by TC-2 (now reserved by
  TB-3).
- Worktree `.wt-track-c` removed (nothing uncommitted); branch `track-c/tc2-one-feed` kept.
- Next Track C Part: TC-3 (rights pipeline for licensed content, code only) or TC-4 ("For you"
  ordering and signals, gated on OD-07). The community run order goes on with step 11
  (`PHASE-01-ARCHITECTURE-AND-CONVENTIONS.md`); step 10 is the founder's walk.
