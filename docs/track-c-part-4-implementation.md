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
