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
