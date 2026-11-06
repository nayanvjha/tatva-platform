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

## For phase TC5.3 (6 Nov 2026)

The app: labels, attribution and share on both ST-02 screens. Jest only; no simulator. Nothing pushed, merged or deployed; no `pnpm check` ran.

**Data layer (`apps/mobile/src/lib/studio.ts`)**
- `studioApi.attribution`, `studioApi.community`, `studioApi.sameMaker` with the TC5.1 schemas (screen ST-02).
- `studioAppLink(kind, id)`: `tatva://studio/{id}` or `tatva://studio/library/{id}`.
- `useStudioPart(key, part, load)`: one ST-02 part read beside the detail (started at once, never waited on); `undefined` while loading, the answer, or `null` on failure. A failure is logged by `studioDetailLog.failed` as a Sentry breadcrumb (category `studio.detail`, the error code only; nothing personal), because the lint rules forbid `console`.
- `lib/share.ts`: `shareLink(title, url, also?)` now resolves `true` when the sheet reports a share (false when iOS reports a dismissal) and takes an optional second address for the message. Existing callers ignore the result; their tests pass unchanged.

**Components (`apps/mobile/src/components/studio/`)**
- `KindTag.tsx`: `SampleTag`, `AITag` (scrim on a photo) or a quiet `Tag` with the kind word, by the server's tag.
- `FactBadges.tsx`: `StatusPill` with words; renders nothing when both badges are false.
- `ShareSheet.tsx`: the footer Share (icon and label "Share"); the app link, plus the web address only while `useCommunityStatus().web` is on and the build has a web origin; `studio_shared { target: 'design', target_id, channel: 'system_sheet' }` once per completed share; "Could not share. Try again." on a rejected share; offline still opens the sheet.
- `AttributionFooter.tsx`: credit variants `licence` (as TC-3), `professional` ("Photo by {name}", a 44 pt link to `/professionals/{slug}`) and `ai` ("Made with AI"), plus an optional rights line; `footerCredit` maps the server's credit.
- `ContentKindLine` accepts `concept`; `copy.ts` adds the TC-5b strings.

**Screens**
- `StudioDesignScreen`: the AI tag on the photo or "Sample" as before; the AI line under the title; `FactBadges`; the attribution footer and rights line under the maker card; Share in the footer. For an AI concept the maker card and "Message {first}" are not drawn, so no person is named.
- `LibraryDesignScreen`: the kind line now sits before the title (VoiceOver reads it first) and says "Concept" when the attribution says so; footer and rights line from the attribution, falling back to the detail's licence text when that read fails; Share is `ShareSheet` with the app link.

**Departures**
- The TC3.3 library Share sent `{web origin}/studio/library/{id}` (a page that does not exist) and was hidden without a web origin. It is replaced by the app link, always drawn (D-TC-83); the old test in `studio-library.test.tsx` is updated with the decision cited.
- `STUDIO.attribution` changes from "Credit" to "Attribution", so the licence footer reads "Attribution: {text}" like the professional footer (the plan's VoiceOver wording). No test read the old word.

**Tests run:** new `src/lib/studio-detail-tc5.test.tsx` 16 passed (idea kind and credit link with its 44 pt target, Sample, rights line, attribution failure logged with no error state; library kind line, "Concept", rights line, fallback, kind line before the title; the AI path with no person; badges as a component and never on either screen; Share keys, app link, web address with `web`, dismissal, offline and the failure toast, the library link). Required suites: `tc2-app`, `studio-screens`, `studio-library` (one test updated), `studio-search-tc4` passed; `pro-profile` and `profile-screens` (other `shareLink` callers) passed: 162 in all. Mobile typecheck and lint clean.

## For phase TC5.4 (6 Nov 2026)

The app: Saved, "Adapt to my room", the project carousel, "From {first}" and "See all". Jest only; no simulator. Nothing pushed, merged or deployed; no `pnpm check` ran.

**ST-02 idea design (`StudioDesignScreen`)**
- Saved (D-TC-82): `GET /studio/designs/{id}/community` read beside the detail; the footer Save reads "Saved" at open when `saved` is true. Once the save sheet has been opened, the saver's own saved-in answer wins (the C-02 rule). A failed read leaves "Save" and logs. No like, heart, comment or count control is drawn on either screen.
- `AdaptToRoom` (Track B's component, imported, not edited) under "Message {first}" with the photo's `idea.id`; it hides itself while `GET /design/status` is off and for the maker; not drawn on a library design or for an AI concept. No design event (D-TC-84).
- `ProjectPhotos` (new, `components/studio/ProjectPhotos.tsx`) under the photo: the public project read, `positionsOf`, `IdeaStrip` and `ImageViewer`, all imported unchanged from C-02's pieces. Three skeleton slots while loading (hidden from screen readers, the section marked busy); the other positions in project order (up to 12); a tap opens the viewer at that position; nothing for a one-position project or a failed read (logged). `studio_carousel_swiped { index }` once per viewer session, on close, with the furthest index reached (at least the opening one; capped at 49), never without a swipe.
- "From {first}" (D-TC-86): `GET /studio/designs/{id}/same-maker` as Studio tiles; a tap opens ST-02 with `studio_design_opened { from: 'related' }`; hidden when empty or failing; never asked on a library design; not drawn for an AI concept.
- "See all" (D-TC-87): `MoreInHeader` (new) beside "More in {category}" on both ST-02 screens pushes `/studio/category/{slug}?from=detail` (a 44 pt link labelled "See all in {category}").

**ST-04:** `app/studio/category/[slug].tsx` reads `from` and passes `detail` only for that exact value (anything else is `link`); `CategoryPage` takes `from` (default `link`) into `studio_category_opened`. `studioCategoryHref(slug, from?)`.

**Departures**
- The viewer's image mapping (positions to `ViewerImage`, pairs as two sides) is written in `ProjectPhotos` rather than moved out of `IdeaScreen`: moving it would change C-02's file, and the plan says C-02 is not changed. The shared pieces (`positionsOf`, `IdeaStrip`, `STRIP_TILE`, `ImageViewer`) are imported, not copied.
- The strip's tile labels use "Photo {n} of {m}, {project title}" (the C-02 form with the Studio copy `photoOf`); the viewer's own counter reads "Photo {n} of {m}".
- C-02 suites were not run: no C-02 file changed, and the run list for this Part is limited to the files touched.

**Tests run:** `src/lib/studio-detail-tc5.test.tsx` now 33 passed (17 new for TC5.4: Saved at open, community failure, no social control on either screen; Adapt on, off, for the maker and absent on a library design; skeleton slots; eight thumbnails in order, the viewer at the tapped position, a swipe, the pair toggle; the swipe event once with the furthest index and never without a swipe; no strip for one position; project failure logged; reduced motion passed through; the same-maker rail, hidden when empty or failing and never asked on a library design; "See all" on both screens; ST-04 `from: 'detail'` through its route and `link` otherwise). Required suites `tc2-app`, `studio-screens`, `studio-library`, `studio-search-tc4` and the `shareLink` callers `pro-profile`, `profile-screens`: 179 passed with the new file. api `event-coverage` and `analytics-privacy` 7 passed. Mobile typecheck and lint clean.

**Left for TC5.5:** local timing of the three routes and `EXPLAIN ANALYZE` of `studioSameMakerQuery` on the 10k seed; the single full `pnpm check` (not run in TC5.1 to TC5.4, by instruction); contracts version at merge.

## For phase TC5.5 (timing) (6 Nov 2026)

`EXPLAIN ANALYZE` and local timing of the three detail routes. The full `pnpm check` (TC5.5 step 4) is left to the coordinator, who runs the single check. Nothing pushed, merged or deployed.

**Data:** throwaway `tatva_tc5load` on the local Postgres (127.0.0.1:5433), migrated to 0032, seeds 001 to 025 (settings 72), `seed-10k.sql`, `seed-10k-images.sql`, `seed-10k-search.sql`, `seed-studio-find.sql`, and the new `infra/load/seed-studio-detail.sql` (moves designed projects to one busy maker, 60 projects and 69 designs, and to 100 makers with 5 projects each; 1,268 makers keep one project). 2,000 published idea designs, 35,313 eligible ideas, no library designs. Dropped afterwards; Valkey database 15 flushed. The `tatva` dev database, the existing `tatva_load`, staging and production were not touched.

**Fix forward (product code):** the first `studioSameMakerQuery` ran 156 ms (busiest maker) and 101 ms (one design): the base row's plain join hashed the whole `ideas_eligible` view (62 ms), every published design was checked against the view before the maker filter, and every candidate got `decorate`'s window lookups. The query now reads the base row by a LATERAL primary-key lookup, drives the maker's designs from `portfolio_projects` and `portfolio_images` by index (the base row's ids as InitPlan parameters), ranks on the eligible row read by primary key, and decorates only the page. After: 29.8 ms and 2.4 ms. Same answers: `test/studio-detail-tc5.e2e.test.ts` 26 passed; api typecheck and lint clean. The frozen routes' SQL is untouched (`candidates()` and `decorate()` unchanged).

**Plans:** `infra/load/explain-studio-same-maker.txt` (from the new `infra/load/explain-studio-detail.mjs`): same-maker busiest 29.8 ms, with a viewer 29.2 ms, one design 2.4 ms; detail row 1.4 ms; kind facts 0.03 ms; saved check 0.02 ms.

**Timing** (new `infra/load/studio-detail-run.mjs`; local, Apple M1, 8 cores, 8 GB, PostgreSQL 16.14, one API process, guests, 6 Nov 2026; p50 / p95 ms, 0 errors): 1 client (5 s) attribution 9 / 11, community 9 / 11, same-maker 23 / 45, busiest maker 46 / 47; 5 clients (30 s) 16 / 19, 14 / 17, 39 / 72, 75 / 86; 20 clients (60 s) 74 / 96, 47 / 64, 116 / 178, 174 / 210. Budget 500 ms p95 (D-TC-06) met for every route at every level, so no backlog row. Detail in `infra/load/README.md`.

**Not measured:** library designs (none seeded; the library branch returns at once), and the signed-in `community` saved check under load (guests only; the statement alone is 0.02 ms).

## For phase TC5.5 (check, 6 Nov 2026)

- `pnpm check` alone on `304ff80`: format, lint and typecheck clean; contracts 201, core 254, db 157,
  worker 133, web 296, ai 43, design 40, storage 7, tokens 4; app 1,976 of 1,977 with
  `portfolio-editor.test.tsx` (P-14 step 4, untouched by this Part) waiting past its limit under load
  (62 of 62 alone). The API suite, stopped by that failure, then ran alone: 1,215 tests in 112 files;
  scripts 22; app lint clean.
- Against main at the start of the Part (`5d8d87e`): contracts 190 to 201, core 238 to 254, db 156 to
  157, API 1,187 to 1,215, app 1,944 to 1,977.
- Contracts **0.49.0** at merge.

## For phase TC5.6: merge, deploy, update and the walk (6 Nov 2026)

- **Merge** `a119cc7` (`--no-ff`, main checkout), pushed; main had not moved, so no rebase. Contracts
  0.49.0.
- **CI** run on `a119cc7` green first time (lint, typecheck, test, build; web smoke; AI evaluation;
  secret scan; workflows); images green.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS; seed `025_studio_detail_settings.sql`
  applied; `/healthz` 200. `features.design_studio` unchanged (on in staging, test AI only). The
  rights line stays **off** on staging: `studio.rights_line.enabled` is not a `features.*` key, so
  `STAGING_FEATURES` cannot set it, and the settings CLI needs a staff sign-in, which this session
  does not create (TC5-Q2 waits on the founder).
- **Smoke** (guest, then test number 9000000004 signed in once; code and token never printed):
  - attribution for a sample idea design (Deepak Chauhan): `content_kind` `completed_project`, tag
    `sample`, credit `professional` / `photo` with the name and slug, `rights_line` null, both badges
    false;
  - attribution for the pilot: `content_kind` `editorial`, tag `sample` (a seed design keeps "Sample",
    D-TC-77), credit `source` "Tatva editorial" with the text "Photo for Tatva (staging test image)"
    verbatim;
  - a random id 404 `STUDIO_DESIGN_NOT_FOUND`;
  - same-maker 2 designs, all from the maker's other projects;
  - community for a guest and before saving: zero counts, `saved` false; after saving the photo to a
    new test board `saved` true; after deleting the board `saved` false again (board removed);
  - the frozen routes keep their keys: design detail, library design detail, `GET /studio/feed`,
    `POST /studio/find`, `GET /canvas/feed`.
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `a119cc7`: update group
  `76a52160-ec18-4ccf-a21a-13bb487cd6d2`. No simulator.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC5.md`, 12 steps (F-001 to F-012), tracker "Tatva
  detail page walk", https://claude.ai/artifact/M9h4D1hGpfydWFjoM8yLDP (db, user, assets), probe mark
  round trip passed.

## For phase TC5.7: records (6 Nov 2026)

Records only; no code changed. Nothing committed, pushed or checked in this phase (the coordinator commits, and ticks run order step 14). The worktree `.wt-track-c` is kept.

- **Switch states in one place:** `studio.rights_line.enabled` off in production and on staging (TC5-Q2 needs a staff sign-in; TC5-Q1 and TC5-Q7 need counsel); "Adapt to my room" on ST-02 behind `features.design_studio`, on in staging only, production waits on F-1; `features.studio_web` off, so Share sends the app link only.
- **Updated:** `docs/development-phases.md` (TC-5b row), `docs/decision-log.md` (D-TC-75 to D-TC-90 as built, still REVIEW), `docs/community-conventions.md` section 5; `infra/load/README.md` checked (written in TC5.5). Knowledge base and roadmap: `17-BUILD-ROADMAP/05-STATUS-AND-SEQUENCE.md`, `30-DIAGNOSIS-AND-TRACKS/report/07-TRACK-C-COMMUNITY.md` (Part TC-5b done), `30/backlog/TRACK-B.md` (B-BL-07 DS-02 copy on a 404, B-BL-08 the adapt event), `30/RESERVATIONS.md` (seed 025 and contracts 0.49.0 MERGED in `a119cc7`), and in `29-KNOWLEDGE-BASE`: `CREATOR_PROFILES.md`, `AI_DESIGN_INTEGRATION.md`, `DISCOVERY_FEED.md`, `FEATURE_MAP.md`, `DECISION_REGISTER.md` (KB-D-351 to KB-D-366), `CHANGELOG.md`, `COMMUNITY/CURRENT_CANVAS_FEATURE_AUDIT.md`, `CONTENT_TAXONOMY.md`, `COMMUNITY_UI_UX_SPECIFICATION.md`.
- **No Track C backlog row:** every route met the 500 ms p95 budget (D-TC-06) in TC5.5.
- **Next:** community run order step 15, plan first.
