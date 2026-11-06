# Track C Part 5 (TC-5b): the detail page, content kinds, attribution and today's actions

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC5-PLAN.md`. Phases: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-5/`. Prompt: community run order step 14 (`PHASE-05-DETAIL-PAGE-AND-CONTENT-KINDS.md`).

## For phase TC5.0 (6 Nov 2026, planning only)

**What was done:** the plan was written against `main` at `ff8155b` (TC4.7 record, after the TC-4b merge `e19877f`; contracts 0.48.0, migrations to 0032, seeds to 024, settings 71). Decisions D-TC-75 to D-TC-90 were added to `docs/decision-log.md` after D-TC-74 as REVIEW. No code changed; nothing was committed or pushed in this phase.

**Name:** `30-DIAGNOSIS-AND-TRACKS/report/07-TRACK-C-COMMUNITY.md:137` already names Part TC-5 "Own photos on boards", so this Part is "TC-5b" in records; folder `TRACK-C-PART-5`, phases TC5.0 to TC5.7 (D-TC-75).

**Numbers:** no migration (content kind is derived from existing columns). Seed `025_studio_detail_settings.sql` (`studio.rights_line`, `studio.feed.same_maker_limit`; settings 71 to 72) RESERVED in `RESERVATIONS.md` on 6 Nov 2026. Contracts version at merge, 0.49.0 or later.

**What the plan settles:**
- `contentKind()` and two badge predicates in `packages/core` (D-TC-76, D-TC-81); tags per kind, tiles keep the frozen library label (D-TC-77).
- Three new routes, because the shipped detail shapes are strict: `GET /studio/designs/{id}/attribution`, `/community` and `/same-maker` (D-TC-78, D-TC-82, D-TC-86).
- Attribution copy and a counsel-gated rights line from a setting, off (D-TC-79, D-TC-80).
- Share sends the app link through the existing `shareLink` and client event `studio_shared`; no share-link route; the library screen's web-only Share is replaced (D-TC-83).
- "Adapt to my room" on ST-02 idea designs behind `features.design_studio` (staging only; production waits on F-1); no design event (D-TC-84).
- The ST-02 project carousel from C-02's source; C-02 unchanged (D-TC-85).
- "See all" from ST-02 to ST-04, closing the TC-4b gap (D-TC-87).

**Contradictions found (detail in `TRACK-C-PART-5/02`, X-1 to X-16):** the detail shapes are shipped and strict; share already exists on five screens and `studio_shared` is a client event; no web Studio page exists; C-02 already has the carousel; `relatedQuery` returns Ideas and caps a professional at 2; designer concepts exist only as library assets labelled "Licensed"; `30/07` TC-10 gates ST-02 adapt on F-1; no Studio design links to a review or a design scene; DS-02 says "Couldn't create it" on a 404 (Track B seam).

**Open:** TC5-Q1 to TC5-Q7, defaults in the plan. Gates: F-1 (Adapt in production), counsel (rights line in production). No real AI model is used (MVP-D-003, OD-02, OD-03, OD-08 not recorded). Next: TC5.1.

## For phase TC5.1 (6 Nov 2026)

Core, contracts and seed. Branch `track-c/tc5b-detail-kinds` in `.wt-track-c`, cut from `main` at `5d8d87e` before this phase (so step 1's switch was skipped; the branch has no upstream on purpose). Nothing pushed, merged or deployed; no `pnpm check` ran.

**Core (D-TC-76, D-TC-77, D-TC-81)**
- `packages/core/src/content/content-kind.ts`: `contentKind(facts)` and `tagFor(kind, facts)`, the TC5-PLAN 4.1 table in order (AI first; an AI-edited project photo is `null`; manufacturer channel or `product_photo` kind; `designer_concept`; editorial). `tagFor` gives `ai_concept` even on a seed, then `sample` on any seed, then the kind's tag; "Tatva editorial" uses the same rule as `labelFor`.
- `packages/core/src/content/badges.ts`: `reviewedBadge` and `siteVerifiedSizesBadge` with local structural types (core has no dependencies). A dimension counts only when `site_verified` and `on_site_confirmed` are both present.
- The `tagFor` against `labelFor` agreement check moves to TC5.2 as an API unit test: `labelFor` lives in `apps/api`, which core cannot import.

**Contracts (no route yet; no existing shape changed)**
- `studio.ts`: `StudioContentKind`, `StudioKindTag`, `StudioCredit` (professional, source, ai), `StudioDesignAttribution`, `StudioDesignCommunity`, `StudioSameMakerList` (max 12), `StudioRightsLineSetting`; `StudioFeedSetting` gains optional `same_maker_limit` (0 to 12).
- `community.ts`: `StudioContentLabel` gains `concept_by`.
- `events.ts`: client `studio_carousel_swiped { index 0..49 }` (version 1, no entity); `studio_category_opened.from` gains `detail` (version 2). Both pass the no-PII gate (enums and a bounded integer only).
- CHANGELOG under "Unreleased (track C, part 5b)". OpenAPI regenerated: no change (no route registered yet).

**Seed and settings (D-TC-80, D-TC-88)**
- `packages/db/seeds/025_studio_detail_settings.sql` as TC5-PLAN 4.2: `studio.rights_line` off with the two PROPOSED strings; `studio.feed.same_maker_limit` 6 added only if absent.
- `apps/api/src/modules/settings/keys.ts`: `studioRightsLine`. **Settings count after seed 025: 72** (`migrator.test.ts`).

**Tests run:** core `src/content` 4 files, 49 passed (16 new: 10 derivation and tag, 6 badges); contracts 19 files, 201 passed (11 new); db `migrator.test.ts` 113 passed (1 new: seed 025 values, a staged limit and switch kept on a re-run); api `settings-keys.test.ts` 64 passed (the new key parses as seeded). Typecheck and lint clean for core, contracts and db; api typecheck clean.

## For phase TC5.2 (6 Nov 2026)

The attribution, community and same-maker routes. Nothing pushed, merged or deployed; no `pnpm check` ran.

**Routes (all `auth: optional`, bucket `L-STUDIO-D` plus the guest per-IP bucket, `:id` through the uuid pipe)**
- `GET /studio/designs/:id/attribution`: `contentKind` and `tagFor` from core over the facts the readers hold; credit from the idea's professional (display name and slug), the licence row (text verbatim, URL only when required and present, as `LibraryDesign.attribution`) or `{ kind: 'ai' }` for an AI concept; `rights_line` from `studio.rights_line` (portfolio string for an idea design, licensed string for a library design, null while off and for AI); both badges from the predicates with `null` facts, so false.
- `GET /studio/designs/:id/community`: constants for likes and comments; `saved` real for a signed-in viewer on an idea design while `features.boards` is on.
- `GET /studio/designs/:id/same-maker`: `studioSameMakerQuery` (TC5-PLAN 5.3); `{ data: [] }` for a library design; limit `studio.feed.same_maker_limit` (fallback 6, capped 12), per project `ideas.related.per_project`.
- One private `visibleKind` in `StudioService`: idea when `studioDetailQuery` returns a row, library when `LibraryReader.one` does, otherwise 404. `LibraryReader.one` now also returns `facts { content_kind, channel, file_source_kind }`; `LibraryDesign` is unchanged.

**Departures from the plan (smallest correct thing)**
- Saved: `BoardsService` is exported, but `savedIn` takes a `UserActor` and throws 404 while boards are off, so the Studio module runs one EXISTS (`studioSavedQuery`) with the exact `savedIn` rule (owner, board not deleted, the photo). It does not add the plan's `bi.kind = 'idea'` filter because `savedIn` has none; the e2e test proves both agree. The boards switch is read from `features.boards`.
- `studioSameMakerQuery` filters the maker's designs (`mine` CTE) before `decorate`, so only the maker's rows get the window lookups; tiers, the per-project rank and the final order are as planned. The base row is `candidates()` for the one id, so the viewer's blocks apply there too.
- `studioDesignKindQuery` reads the photo's file source kind and the project's `ai_edited` flag (the maker comes from the detail row already read). An idea design whose facts give `null` (an AI-edited project) answers 404; `ideas_eligible` already excludes it, so this is unreachable.
- The `tagFor` and `labelFor` agreement test lives in `apps/api/test/content-kind-labels.test.ts` (core cannot import the API): 30 rows, 22 agree, the 8 non-manufacturer designer concepts differ as D-TC-77 says.

**Docs:** `apps/api/src/modules/studio/README.md` (new): the three routes, the 404 rule, and that `likes_count`, `liked` and `comments_count` are constants until Phases 6 and 8.

**Tests run:** new `test/studio-detail-tc5.e2e.test.ts` 26 passed (idea and library attribution, the seed tag, the rights line on and off, the designer concept tile against detail, the URL scan, the 404 matrix including AI and member-post rows, blocks both ways and six library gates, community saved for the saver only and off with boards, same-maker order, limit, deep-equality with `GET /studio/designs`, the guest bucket 429 with Retry-After); `test/content-kind-labels.test.ts` 1 passed; `route-coverage` 3, `event-coverage` 2, `analytics-privacy` 5, `settings-keys` 64; frozen suites unchanged and passing: `studio.e2e` 15, `studio-library.e2e` 19 (byte for byte), `studio-find.e2e` 27, `canvas-feed.e2e` 9. Contracts 201 passed after the OpenAPI regeneration (three paths added; the generated file is committed). Typecheck and lint clean for api and contracts.
