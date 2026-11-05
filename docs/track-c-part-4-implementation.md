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
