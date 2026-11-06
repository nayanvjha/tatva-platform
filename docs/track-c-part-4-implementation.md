# Track C Part 4 (TC-4b): search, categories and discovery across Discover

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC4-PLAN.md`. Phases: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-4/`. Prompt: community run order step 13 (`PHASE-04-SEARCH-AND-DISCOVERY.md`).

## For phase TC4.0 (6 Nov 2026, planning only)

**What was done:** the plan was written against `main` at `1aa97d4` (TC3.7 records). Between `8bf3626` and `1aa97d4` only documentation changed, so every code fact in `TRACK-C-PART-4/02-FACTS-DECISIONS-AND-DEFAULTS.md` holds. Decisions D-TC-59 to D-TC-74 were added to `docs/decision-log.md` as REVIEW. No code changed; nothing was committed or pushed in this phase.

**Numbers:** migration `0032_search_and_facets.sql` (`search_chip_pairs`, `file_colour_families`, grants) and seed `024_search_settings.sql` (four settings and two `limits.rate` keys; settings 67 to 71), both RESERVED in `RESERVATIONS.md` on 6 Nov 2026. Contracts version at merge, 0.48.0 or later.

**What the plan settles:**
- A new `POST /studio/find` for idea and library designs and people; `POST /studio/search` keeps its shape (D-TC-60).
- Chip keys `kind:slug` and a core reducer (D-TC-61); the C-BL-03 room widening for one-room Studio categories (D-TC-62).
- Suggest, popular and related routes; the server event `search_chips_used`; J-37 nightly with a floor of 5 (D-TC-65 to D-TC-67).
- `GET /studio/categories/:slug` and ST-04 (D-TC-68); facets behind `features.studio_facets` with the word list off and measured colour from J-38 (D-TC-69).
- Hashtags deferred to Phase 7 (D-TC-70).

**Fact corrected:** seed 007 holds 67 tags: 12 material, 11 colour family, 20 furniture, 6 lighting, 10 feature, 8 theme (counted from its `INSERT INTO tags` block). An earlier count of 22 materials included synonym rows.

**Open:** TC4-Q1 (interim material word list, the run order gate) to TC4-Q7, defaults in the plan. Next: TC4.1.

## For phase TC4.1 (6 Nov 2026)

Schema, settings, the chip event and core. Branch `track-c/tc4b-search` in `.wt-track-c`, cut from `main` at `ed869fa` (created before this phase, so step 1's switch was skipped; the branch has no upstream on purpose; the plan's name `track-c/tc4-search-discovery` was not used). Nothing pushed, merged or deployed; no `pnpm check` ran.

**Migration and seed**
- `packages/db/migrations/0032_search_and_facets.sql`, as the plan: tables `search_chip_pairs` (ordered chip keys, key pattern without `area`, count above 0, two lookup indexes) and `file_colour_families` (share above 0 and at most 1, cascades with its file and tag, index `(tag_id, file_id)`); `SELECT` for `tatva_app` and `tatva_admin`, `SELECT, INSERT, UPDATE, DELETE` for `tatva_worker`, nothing for `tatva_ai`. No existing table, view or index changes.
- `packages/db/seeds/024_search_settings.sql`, as D-TC-73: `features.studio_facets` off, `studio.search`, `studio.search.popular` (empty), `studio.facets` (`material_words` false, the TC4-Q1 gate), and the two `limits.rate` keys, each added only if absent. All numbers PROPOSED.

**Tables added (two):** `search_chip_pairs`, `file_colour_families`; `ALL_TABLES` gains them as `M15_SEARCH_TABLES` and the Drizzle mirror has both. **Settings count after seed 024: 71** (67 plus four keys; the rate keys sit inside the existing `limits.rate` row).

**Core:** chip keys in `ideas-search.ts` (`CHIP_KINDS`, `ChipRef`, `chipKey`, `isChipKey`, `parseChipKey`, the key and slug patterns); new `chip-set.ts` (`chipSet` reducer: add with dedupe and the `SEARCH_CAPS` caps, remove, clear, `from_interpreted`); new `colour.ts` (`hexToLab`, `deltaE`, `familyName`, plus `nearestFamily` for J-38). `apps/api/src/modules/boards/palette.ts` now re-exports the maths from core; `palette.test.ts` is unchanged and passes.

**Contracts:** the TC-4b shapes in `studio.ts` (chips, find, suggest, chip lists, related, category page, facets, three setting schemas), events in `events.ts`, `ST-04` in `COMMUNITY_SCREENS`, CHANGELOG under "Unreleased (track C, part 4b)". No route was added, so the generated OpenAPI document did not change (regenerated and checked).

**API:** setting keys `studioFacetsFeature`, `studioSearch`, `studioSearchPopular`, `studioFacets`. `POST /ideas/search` and `POST /studio/search` write `search_chips_used { surface, chip_keys }` on the first page, in the same transaction as their results event, only when the search used at least one chip (plan section 9). The helper is `IdeasSearchService.chipsUsed`, shared with Studio search.

**Tests run:** `@tatva/db` 156 (main 151; migrator plus five 0032 cases: mirror, pair constraints with the no-PII planted values, share range and cascade, grants, seed); `@tatva/core` 236; `@tatva/contracts` 190 (main 177; new `studio-search.test.ts`, event registry and screen count updated); api `ideas-search.e2e` 20 and `studio-search.e2e` 13 (two and one new cases: one row on the first page only, keys only, guest row with no user id, member row with the user, none without chips), `settings-keys` 63, `palette` 6, `event-coverage`, and the frozen suites `studio.e2e`, `canvas-feed.e2e`, `studio-library.e2e` (45 with event coverage). Typecheck and lint clean in db, core, contracts and api.

**Where the build departs from the plan**
- Suggest's `q` pattern is `^[\p{L}\p{M} -]+$`, not `^[\p{L} -]+$`: Devanagari vowel signs are combining marks (`\p{M}`), so the planned pattern refused "पूजा". Digits are still refused.
- `search_chips_used` is in `SERVER_EVENTS_NEVER_FORWARDED`, as plan section 9 says ("never forwarded").
- `studio_suggest_used.position` allows 0 to 19 (the list's schema maximum is 20 rows) rather than 0 to 7, so a raised `suggest_limit` never makes the app's event invalid; `studio_related_used` allows 0 to 11 for the same reason.

## For phase TC4.2 (6 Nov 2026)

The find route, the people scope and the category route, on `track-c/tc4b-search` after TC4.1. Nothing pushed, merged or deployed; no `pnpm check` ran.

**Routes (both `optional` access, 404 while `features.studio` is off):**
- `POST /studio/find`: member bucket `L-STUDIO-F` (`ideas_search_member_per_min`), guest per-IP bucket `L-STUDIO-FG` (`ideas_search_guest_per_min`). Designs scope: chips from `q` (`extractChips`) and the sent chips, re-validated against the cached dictionary (new core `dictionaryChips`); unknown ones dropped and counted in `meta.dropped_count`; merged sent chips first, then the text's, under `SEARCH_CAPS`, with any chip past a cap going back to the text by its label. Room, style, trade and area chips filter; tag chips join the text by name (facet predicates wait for TC4.4). First page writes `studio_search_results` and `search_chips_used` in one transaction. People scope: the residual text goes to the exported `DiscoveryService.search`; under 2 characters an empty page with no call.
- `GET /studio/categories/:slug`: `{ id, slug, name, descriptor, rooms }` for an active category; 404 `NOT_FOUND` for unknown, malformed, draft or inactive slugs. Bucket `L-STUDIO` plus the Studio guest bucket.

**Code:** `studio.query.ts` gains `CandidateOptions.widenRooms` (the D-TC-62 fragment inside the existing eligibility check, used by `studioSearchQuery` and `studioFindQuery` only), `studioFindQuery`, `textScore`, `textMatch` and `studioCategoryPageQuery`; `LibraryReader.search(filters, text)`; `StudioService.find`, `findPeople`, `categoryPage` and a shared `shape` (the feed's existing shaping, moved out of `mixed` unchanged); `StudioModule` imports `DiscoveryModule`. OpenAPI regenerated and committed.

**Query plan notes (on paper, not measured; TC4.6 measures):** the idea branch is the existing `candidates()` (partial indexes on `studio_designs`, primary-key checks into `ideas_eligible`), so without the widening its SQL text is byte for byte what the frozen routes run. The library branch reads `library_designs_eligible` and joins `studio_designs` by primary key for `search_text`. Both branches use `<%` on `studio_designs.search_text`, which has the trigram index `studio_designs_search_trgm_idx` (0028:84). `count(*) OVER ()` counts every match before the keyset, as `studioSearchQuery` already does, so a broad text costs the full match set; this is the figure TC4.6 should record.

**Tests run:** new `test/studio-find.e2e.test.ts`, 27 cases (chips only, category only, idea items deep-equal to `POST /studio/search` for three texts, text plus chips with library attribution, style, trade and area leaving library out, narrowing and widening, dropped and capped chips, refusals, the seven library gates plus the external switch, C-BL-03 in both routes with bedroom not widening to wardrobes and the feed unchanged, five cursor refusals across routes and scopes, people by business name with one `search_performed`, blocks both ways, the no-call empty page, Studio off, guest 429 with Retry-After, the events, the category page and its 404s). Also `route-coverage` (two new routes), `event-coverage`, `studio.e2e`, `studio-search.e2e`, `canvas-feed.e2e`, `studio-library.e2e` (the TC3.3 byte-for-byte suite): 61, all passing. Contracts 190 (OpenAPI path list updated), core 237. Typecheck and lint clean in core, contracts and api.

**Where the build departs from the plan**
- A room chip matches the photo's (or asset's) room or a one-room category, so "living" also finds a design filed under Pooja corners whose photo is a living room. This is the plan's own condition (the photo-room match was always there); test 1 records it.
- The widening sits inside the existing `EXISTS (... ideas_eligible ...)` check rather than as a second `EXISTS`, so there is one eligibility read per design.
- The TC3.3 byte-for-byte suite compares two reads within one run, both with the widening, so it cannot show the `POST /studio/search` change; `studio-find.e2e` proves the pooja widening there instead. Its own pooja fixture (photo room pooja in Pooja corners) is unchanged by the widening.
- No separate access suite lists Studio routes; `route-coverage` is the access gate and lists both new routes.
- A people-scope request whose residual is under 2 characters returns the empty page without reading its cursor.

**Left for TC4.3:** `GET /studio/search/suggest`, `/popular`, `/related` and J-37; facet predicates (the hooks in `studioFindQuery` and `LibraryReader.search`) are TC4.4.

## For phase TC4.3 (6 Nov 2026)

Suggestions, popular and related searches, and J-37, on `track-c/tc4b-search` after TC4.2. Nothing pushed, merged or deployed; no `pnpm check` ran.

**Routes** (optional access, 404 while `features.studio` is off; route coverage lists all three):
- `GET /studio/search/suggest?q=`: phrases from the search dictionary (styles, trades, areas, active tags and synonyms, rooms and room synonyms) and active Studio category names, in phrase form. A row matches when its phrase starts with `q` or has a word starting with it. One row per `kind:slug` (its shortest phrase), ordered room, Studio category, style, trade, area, then tag kinds, then shorter phrase, then label; at most `studio.search.suggest_limit`. Buckets `L-STUDIO-SU` (member, `studio_suggest_member_per_min`) and `L-STUDIO-SUG` (guest per IP, `studio_suggest_guest_per_ip_min`).
- `GET /studio/search/popular`: the keys in `studio.search.popular`, labelled from the dictionary at read time; keys no longer in the dictionary (inactive) and area keys are dropped; no count is served.
- `GET /studio/search/related?chips=`: the other side of `search_chip_pairs` rows for any given key, best count (the highest across the given keys) then key, excluding given and inactive chips, at most `related_limit`.

**Worker:** `apps/worker/src/jobs/studio-search-popular.ts`, J-37, registered daily (`SCHEDULE.daily`) on the maintenance queue. It reads only `props -> 'chip_keys'` of `search_chips_used` rows in the window; a member counts once per key per UTC day, a guest event once; area keys, unknown room slugs and inactive styles, trades and tags are dropped; the floor `min_count` applies to popular chips and pairs alike; popular counts are rounded down to 10. The setting update, the `DELETE` and the pair `INSERT` share one transaction.

**Code:** `apps/api/src/modules/studio/search-aids.service.ts` (new); three routes in `studio.controller.ts`; `StudioModule` provides the service. OpenAPI regenerated and committed; CHANGELOG updated.

**Tests run:** new `test/studio-search-aids.e2e.test.ts` (13 cases) and `apps/worker/test/studio-search-popular.test.ts` (6 cases: window, member day and guest counting, the floor, area, inactive style and tag and unknown room dropped, rounding to 10, `popular_limit`, pairs in order, a planted failure leaving the old pairs and the old popular value, a bad setting refused, and a source check that `chip_keys` is the only prop read). Full worker suite 129 (17 files). Api `route-coverage`, `event-coverage`, `studio.e2e`, `studio-search.e2e`, `canvas-feed.e2e`, `studio-library.e2e`, `studio-find.e2e` all pass (85 with coverage). Contracts 190. Typecheck and lint clean in api, worker and contracts.

**Where the build departs from the plan**
- The three routes live in the existing `StudioController` (sharing its guest bucket helper) with the logic in `search-aids.service.ts`, rather than a separate `search-aids.controller.ts`.
- Suggest filters the cached phrase list with a linear scan instead of a binary search. A binary search covers only the "starts with" half of the rule, and the list is a few hundred phrases (from seed 007 and the taxonomy seeds, not measured).
- Related answers 400 for a well-formed key the dictionary does not know (the phase file's test), so an app holding a chip that has since gone inactive gets a 400; the app should treat any non-200 as "hide the row" (TC4.5).
- The job also checks room keys against the room list from core, so a malformed room slug can never reach `search_chip_pairs`.
- No server event gained an emitter, so `event-coverage` is unchanged. `docs/deploy.md` does not yet list J-37 and J-38 (left for TC4.8 records).

## For phase TC4.4 (6 Nov 2026)

Material and colour facets behind their switch, on `track-c/tc4b-search` after TC4.3. Nothing pushed, merged or deployed; no `pnpm check` ran. `features.studio_facets` stays off and `studio.facets.material_words` stays false (TC4-Q1 unanswered); `colour_derived` stays true as seeded, but only matters once the facet switch is on.

**Route:** `GET /studio/facets?category=` (optional access, bucket `L-STUDIO` plus the Studio guest bucket): 404 while `features.studio` or `features.studio_facets` is off; 400 for an unknown category. Options are the active material and colour family tags with a `professional`, `staff` or `confirmed` row (`source <> 'model_suggested'`) on the file of an eligible design of either kind (`basis: tagged`); with `material_words` true, materials whose name or synonym appears as a whole word in an eligible design's search text (`mentioned`); with `colour_derived` true, colour families measured at or above `colour_min_share` (`measured`). One option per tag (tagged wins); options in the vocabulary's order; an empty group is omitted.

**Find:** with the switch on, material and colour family chips no longer join the text; they become predicates on the design's file (idea: the eligible photo's `file_id`; library: `library_designs_eligible.file_id`), OR within a kind and AND across kinds, inside each kind's existing eligibility (`facets.query.ts`, used by `candidates()` and `LibraryReader.search`). The cursor hash includes the facet filter. With the switch off, find behaves exactly as in TC4.2.

**Worker:** J-38 `studio-colour-families` (`apps/worker/src/jobs/studio-colour-families.ts`), hourly, using the new core `colourFamilyShares` (nearest active family by CIELAB, shares summed and divided by the total weight, kept at or above the floor). It walks every due file in batches of 500 (PROPOSED) by file id, replaces each file's rows in one transaction, and first removes rows of colour families that are no longer active.

**Tests run:** new `test/studio-facets.e2e.test.ts` (8 cases: off gives 404 and chips only join text; on: allowed sources only, a model guess never lists or filters, idea and library filtering, OR and AND, category scoping and omitted groups, measured colours with the floor and with `colour_derived` off, the word list off then on with "mentioned", hidden, blocked and expired designs never appearing). New `apps/worker/test/studio-colour-families.test.ts` (4 cases). Full worker suite 133 (18 files). Api: `route-coverage`, `event-coverage`, `settings-keys`, `palette`, `studio.e2e`, `studio-search.e2e`, `canvas-feed.e2e`, `studio-library.e2e`, `studio-find.e2e`, `studio-search-aids.e2e`, `studio-facets.e2e`: 178, all passing. Core 238, contracts 190. Typecheck and lint clean in core, contracts, api and worker.

**Where the build departs from the plan**
- EXPLAIN on the local 10k seed was not run: no `tatva_load` database exists on the local Postgres (checked 6 Nov 2026), and building it is TC4.6's load step. No index was added. The predicate `ft.source <> 'model_suggested'` matches `file_tags_tag_visible_idx` (0013:116) and `file_colour_families_tag_idx` covers the measured lookup; TC4.6 should confirm both with EXPLAIN.
- The word-list option and filter match a whole word in the design's search text (title, summary, category name and the project's text), not only the description. That is the plan's `d.search_text` predicate. As the facets test shows, "Brass guess room" in a title counts as a mention.
- A file whose colours give no family at or above the floor keeps no rows, so J-38 measures it again each hour (arithmetic only; the run walks all due files by keyset, so nothing starves).
- `colourFamilyShares` was added to core beside the moved maths, for J-38.

## For phase TC4.5 (6 Nov 2026)

The app side: ST-03 rebuilt on `POST /studio/find`, ST-04 the category page, and the TC-4b client events, on `track-c/tc4b-search` after TC4.4. Nothing pushed, merged or deployed; no `pnpm check` ran; the app was not run on a simulator or emulator (jest only). Contracts did not change.

**API client (`apps/mobile/src/lib/studio.ts`):** `find` (the text only in the POST body; chips sent as `{ kind, slug }` only, through `studioFindBody`), `suggest` (only when the word matches `SUGGEST_TEXT`, letters, marks, spaces and hyphens, 1 to 40), `popular`, `related` (chip keys repeated as `chips=`), `categoryPage`, `categoryFeed` (`GET /studio/feed?category=`) and `facets`; `studioCategoryHref`.

**ST-03 (`components/studio/StudioSearchScreen.tsx`, parts in `components/studio/search/`):**
- `ChipRow`: the chips above the field, one sideways row, each chip a 44 pt control named "Style, Japandi, remove", "Clear all" at the end. The core `chipSet` reducer adds and removes; after each designs answer `meta.interpreted` replaces the set and the field keeps `meta.residual`, still editable. The field's name carries the chip count ("Search designs, 2 chips").
- `SuggestionList`: asked 250 ms after the last key (D-TC-72, PROPOSED), never per key; a three-row skeleton while waiting; at most 8 rows; a list for screen readers; `studio_suggest_used { position }`. A Studio category row sets the category, not a chip. Offline: none.
- Popular chips under the empty field (hidden while loading, when empty and on any failure; `studio_popular_used`); related chips under the count line after a search with chips (hidden when empty and on any answer but 200; `studio_related_used`).
- Designs and People tabs. Designs: idea and library tiles (`feedItem`), each opening its own ST-02 route. People: `PersonRow` (business name or name, compact Verified mark, "Sample" where set, trade and first area; opens the profile; `studio_people_opened { position }`); no Follow control anywhere; the empty state reads "Search by business name".
- `StudioFacetSheet`: the Filters control shows only when `GET /studio/facets` answers 200 with at least one group (404 while the switch is off hides it); groups as the server sends them; options split under "Confirmed by the professional or Tatva", "Mentioned in the description" and "Measured from the photo"; applying turns them into material and colour family chips and sends `studio_facet_applied { kind }` once per group used.
- With no chips and under 2 letters the screen shows the feed in place (`GET /studio/feed`, the category's if one is set). A rate limit shows a banner and keeps the words; a network failure goes quietly back; offline keeps the results on screen.
- `studio_search_submitted` now carries `scope`.

**ST-04 (`components/studio/CategoryPage.tsx`, route `app/studio/category/[slug].tsx`, `screen-ids.ts` maps it to ST-04):** title 1 (Spectral 26) as a heading, the descriptor, room chips from `rooms`, the mixed feed with the category fixed and the grid named "Designs for {category}". States: skeleton header; empty "No designs in {category} yet" with the room chips disabled; a 404 shows the ST-02 "gone" pattern ("This category is not available.", back to the Studio); an error offers Try again. `studio_category_opened { category_id, from: 'link' }` once per category per visit.

**Tests run:** new `src/lib/studio-search-tc4.test.tsx`, 31 cases (chips, suggestions with fake timers, popular, related, tabs and People, mixed kinds, facets on 404 and 200, rate limit, offline, events parsed against their schemas with no typed word in any prop or link, ST-04 states and its route). Also `tc2-app` (22; its eight ST-03 cases now answer on `POST /studio/find`: route, body and result fixture changed, expectations otherwise the same), `studio-screens`, `studio-library`, `screen-ids`: 85 in all, passing. Mobile typecheck, token lint and eslint clean. Mobile full count: 1,909 on main plus these 31, so 1,940 expected when the full suite runs in TC4.6 (not run here).

**Where the build departs from the plan**
- Suggest is asked for the last word being typed, not the whole field, so after a search left "arch" in the field, typing "arch bei" asks for "bei"; choosing a row removes that word.
- The chip row sits above the field, as the phase file says (UI spec 2.2 puts it under).
- "Clear all" with no usable words left returns to the idle screen with the popular chips (walk step 7); removing the last chip one by one shows the feed (the phase file's edge case).
- `studio_search_submitted` fires on every first page of a find (submit, chip change, tab, category, facets), as the TC-2 screen fired it on every run.
- People with no words left shows its empty state without a call (the server would answer an empty page).
- ST-04 shows room chips only for a category with more than one room: a one-room category has nothing for them to narrow. No in-app link to ST-04 was added: ST-01 category chips keep filtering in place (plan section 7), so `from` is always `link` today.
- Session recents in the idle state (plan section 7) were not built; the phase file does not list them.
- `studioApi.search` (the frozen `POST /studio/search`) stays in the client but the app no longer calls it.

**Left for TC4.6:** the full `pnpm check` (with the 1,940 mobile count), the load and EXPLAIN runs. For the walk: the 13 steps in the plan on both phones; whether the chip row above the field reads well; session recents, if wanted.

## For phase TC4.6 (load) (6 Nov 2026)

Steps 1 to 4 of TC4.6, on `track-c/tc4b-search` after TC4.5 (`acd960d`). Step 5, the full `pnpm check`, did not run in this session: the founder runs it alone afterwards, and its counts go in a later "For phase TC4.6 (check)" section. Nothing pushed, merged or deployed. No turbo check was running before or during the runs (checked with `pgrep`).

**Database:** throwaway `tatva_tc4load` on the local Postgres (127.0.0.1:5433), migrated to 0032, seeds 001 to 024, `seed-10k.sql`, `seed-10k-images.sql`, `seed-10k-search.sql`, then the new `infra/load/seed-studio-find.sql`. Dropped afterwards, and its Valkey database flushed. The `tatva` dev database, staging and production were not touched.

**Seeded counts:** 10,000 professionals and projects; 35,173 eligible ideas; 10 active Studio categories with 200 published idea designs each (2,000, ten per category in turn over the first 2,000 ideas by id, search text filled); 5 active styles and 4,027 project style rows (798 design projects styled); material `file_tags` 14,035 visible (confirmed or professional) and 7,063 `model_suggested`; colour family `file_tags` 10,650 confirmed; `file_colour_families` 42,318; on the design photos 813 visible material rows and 1,206 files with measured colours. No library designs (`library_designs_eligible` 0). `features.studio` and `features.studio_facets` on; Studio buckets opened.

**Plans (`infra/load/explain-studio-find.txt`, from `explain-studio-find.mjs`):** chip-only 25.1 ms, chips plus style 6.3 ms, text "warm wooden" 40.9 ms, text "teak" 55.4 ms, room plus material facet 6.3 ms, room plus colour facet 8.2 ms, category feed page 2.2 ms, capped style count 3.2 ms (single statements). Text is a sequential scan of `studio_designs` with `<%` as a filter at 2,000 designs.

**Index finding (X-4):** the colour facet (tag or measured) and the bare `EXISTS` probe use `file_tags_tag_visible_idx` (index only scan) and `file_colour_families_tag_idx`. The material facet alone is probed per candidate through `file_tags_pkey (file_id, tag_id)`, because the candidates come from `studio_designs` first; both are indexed and fast. No index added.

**Load (local, Apple M1, PostgreSQL 16, one API process, guests; budget 500 ms p95, D-TC-06), p50 / p95 ms, 0 errors:**

| Clients | Find chips | Find text | Find facet | Find people | Suggest | Category feed |
|---|---|---|---|---|---|---|
| 1 (5 s) | 23 / 39 | 25 / 64 | 26 / 36 | 58 / 105 | 2 / 2 | 19 / 20 |
| 5 (30 s) | 41 / 69 | 38 / 98 | 41 / 55 | 76 / 154 | 3 / 4 | 30 / 40 |
| 20 (60 s) | 148 / 194 | 149 / 246 | 164 / 214 | 149 / 260 | 5 / 17 | 146 / 193 |

Every kind meets the budget at 20 clients, so no backlog row was added (F-25's miss was Ideas text search over 10,000 projects). A second 20-client run matched within 10 ms. The mix weights (20, 20, 15, 10, 20, 15) were chosen here; TC4.0 item 10 named the kinds only.

**Style counts (D-TC-68):** the candidate query is in `infra/load/style-counts.mjs` (newest 1,000 eligible idea designs in the category, per active style, capped at 100), timed on the database with one connection per client: 1 client 4 / 4 ms, 5 clients 7 / 8 ms, 20 clients 9 / 134 ms p50 / p95 (two runs, 134 both). Over the 50 ms rule at 20 clients, so the counts do not ship: no `GET /studio/categories/:slug/styles` route, no app change; ST-04 shows no style counts. D-TC-68 stays as built.

**Files:** `infra/load/seed-studio-find.sql`, `explain-studio-find.mjs`, `explain-studio-find.txt`, `studio-find-run.mjs`, `style-counts.mjs` (new); `infra/load/README.md` (new section). No product code changed.

**Where the run departs from the phase file**
- Library designs were not seeded: their fixture needs sources, licences, assets and files; the library branch still runs in every find and feed query and returns no rows, so its cost on real data is not measured.
- Style counts were timed on the database directly, not through a route, because the route is built only if the figure passes.

## For phase TC4.6 (check, 6 Nov 2026)

- `pnpm check` alone on `c3fea66`: format, lint and typecheck clean; contracts 190, core 238, db 156,
  worker 133, web 296, ai 43, design 40, storage 7, tokens 4; app 1,943 of 1,944 with
  `account-settings.test.tsx` waiting past its limit under load (35 of 35 alone). The API suite,
  stopped by that failure, then ran alone and found one real failure: the analytics privacy scan
  refused `search_chips_used.chip_keys` because the chip key pattern used `+` and `*`. The pattern
  now uses bounded counts (`{1,48}`, `{0,8}`; the 60-character cap stays), in `events.ts` and
  `studio.ts` (`7037bc6`). After the fix: contracts 190, API 1,187 in 110 files, the TC4 app suite
  31, scripts 22, app lint clean. A first run also stopped on two unformatted load scripts
  (`c3fea66`).
- Against main at the start of the Part (TC-3 record): contracts 177 to 190, core 227 to 238, db
  151 to 156, worker 123 to 133, API 1,128 to 1,187 (TB-6 and TB-7 merged in between and add to
  these), app 1,909 to 1,944.
- Contracts **0.48.0** at merge (TB-7 took 0.47.0).

## For phase TC4.7: merge, deploy, update and the walk (6 Nov 2026)

- **Merge** `e19877f` (`--no-ff`, main checkout), pushed, no rebase needed (main had not moved).
  Contracts 0.48.0 (TB-7 took 0.47.0).
- **CI:** the first run failed only in web smoke, on `e2e/report-case.spec.ts:452` (ADM-26 below 1024,
  `Cannot read properties of null (reading 'y')`), a page this Part does not touch. A rerun of the
  failed job passed: CI run 42139793846 green. Staging had marked the five deploys SKIPPED while CI
  was red and a rerun does not trigger them, so the five services were redeployed with
  `railway redeploy --from-source`.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS; `applied: 0032`; seed
  `024_search_settings.sql`; `/healthz` 200. `features.studio_facets` added to the api's
  `STAGING_FEATURES` (TC4-Q6 default yes, staging only); the deploy logged `staging features on:
  features.studio_facets`.
- **Smoke** (guests, and test numbers 9000000004 and 9000000005 for ten signed-in searches; codes and
  tokens never printed): "modern living room" 12 designs with the chip `room:living` (staging has no
  active styles, so "modern" is not a chip); with the Beige chip 0; plus "curved sofa" 0 (residual
  "curved"); "pooja" 3, all Pooja corner designs (C-BL-03 fixed on staging); "balcony" holds the
  Tatva editorial library design; people "interiors" 4 sample professionals; suggest "bei" offers
  Beige; suggest "jap" empty because staging has no active style (`GET /taxonomy/styles` answers
  `[]`); `GET /studio/categories/pooja-corners` 200; facets 404 with the switch off, then 200 with a
  Material group of six options and no Colour group (measured colours wait for J-38 and
  `colour_derived`, off); J-37 queued once on the worker (job 5818): it logged 17 events, 2 popular
  chips, 0 pairs, and `GET /studio/search/popular` then answered "Living room" and "Pooja room"
  (X-16: the floor of 5 did not leave it empty with two test numbers searching). The frozen routes
  keep their keys: `POST /studio/search` and `GET /canvas/feed` (`data, meta, next_cursor`), `GET
  /studio/feed` (`data, next_cursor`).
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `e19877f`: update group
  `66ef6fcf-3e0a-4be4-a905-6f0fc5a47c0e`. No simulator.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC4.md`, 12 steps (F-001 to F-012), tracker
  "Tatva search and discovery walk", https://claude.ai/artifact/ABZpBo5Re4TyEMvozX5T12 (db, user,
  assets), probe mark round trip passed. ST-04 is not walked because nothing in the app links to it
  yet.

## For phase TC4.8: records (6 Nov 2026)

Records only; no code changed, no check ran, nothing committed or pushed in this phase. Updated: `docs/development-phases.md` (TC-4b row), `docs/decision-log.md` (as-built notes on D-TC-59, 61, 62, 66, 68, 69, 74; all stay REVIEW), `docs/deploy.md` (J-37 and J-38 job lines, the facet switch), `docs/community-conventions.md` (chip keys and facet labels); `infra/load/README.md` checked (TC4.6 section present). In `TATVA-DOCS`: `17-BUILD-ROADMAP/05-STATUS-AND-SEQUENCE.md` (TC-4b row), `30-DIAGNOSIS-AND-TRACKS/report/07-TRACK-C-COMMUNITY.md` (Part TC-4b done, inheritances), `backlog/TRACK-C.md` (C-BL-03 closed; C-BL-04 style counts), `RESERVATIONS.md` (0032 and 024 MERGED, 0.48.0 row), and the knowledge base (`SEARCH_AND_FILTERS.md`, `FEATURE_MAP.md`, `DECISION_REGISTER.md` section 10, `CHANGELOG.md`, `COMMUNITY/CURRENT_CANVAS_FEATURE_AUDIT.md`, `COMMUNITY/OPEN_QUESTIONS_AND_DECISIONS.md`). The word list question and the facet switch state are written in one place: `OPEN_QUESTIONS_AND_DECISIONS.md` "Search and discovery questions". `RUN_ORDER.md` step 13 is left for the founder to tick.
