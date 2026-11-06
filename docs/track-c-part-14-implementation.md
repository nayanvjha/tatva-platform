# Track C Part 14 (TC-14): measure, harden and regression-test what is built

Prompt: community run order step 27 (`29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/prompts/PHASE-14-PERFORMANCE-SECURITY-TESTING.md`), plan first. Part folder `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-14/`; plan `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC14-PLAN.md`. Decisions D-TC-101 to D-TC-121 in `docs/decision-log.md` (REVIEW).

## For phase TC14.0 (6 Nov 2026, planning only)

**State:** planning only. No code changed, no checks or load runs, nothing committed, pushed or deployed. Read on `main` at `eecf713` after `git pull --ff-only`; no branch switched.

**Scope:** only what is on main: TC-1, TC-2, community Phase 1, TC-3, TC-4b, TC-5b, TC-6a. Steps 16 to 26 were skipped at founder gates, so comments, profiles, following feed, posts, handles, muted authors, counts, link previews, For you, AI actions, the full console, the Phase 13 library and member export are "not applicable yet" (D-TC-102; table in the Part README).

**Numbers (RESERVATIONS.md, RESERVED 6 Nov 2026):** migration `0035_ideas_feed_order.sql` and seed `027_feed_order_settings.sql`, for J-23 only; released in TC14.9 if TC14.2 brings the one feed within budget. No contracts change expected.

**Facts that drive the plan:**
- `GET /canvas/feed` was never timed itself; backlog C-BL-02 quotes the Ideas feed's 820 ms p95 at 20 clients (`infra/load/README.md` MB-4, TC2.1).
- TC-6a's hide and interest predicates were never timed (this repo's `track-c-part-6a-implementation.md:51`).
- No load seed holds library designs or signed-in members.
- The migrator runs one transaction per file, so `CREATE INDEX CONCURRENTLY` is refused (`0017_ideas.sql:62`).
- Every route has a rate bucket through the global guard; buckets fail open on a Valkey error except OTP (`rate-limit.service.ts:50-67`).
- No Track C code fetches a member URL (`library-import.ts` uses `FixtureProvider` only).
- Board names, notes and labels are not screened server-side; the description is (`boards.service.ts:409`).
- No whole-database deletion diff, rate-limit coverage test, Track C uniform-404 sweep, console header or focus spec, or app accessibility sweep exists.

**Phases and sizes (estimates):** TC14.1 load seed, runners and baseline (1 day); TC14.2 fixes without a migration and the J-23 decision (0.5); TC14.3 J-23 if triggered (1.5, else 0); TC14.4 security review and tests (1.25); TC14.5 accessibility (0.75); TC14.6 regression suites, re-timing, full check (1); TC14.7 merge, deploy, update, walk (0.5, founder go-ahead); TC14.8 staging load (gated, default not run); TC14.9 records (0.25). Total 5.75 days without J-23, 7.25 with it.

**Founder questions (defaults):** TC14-Q1 load assumptions (placeholders); Q2 rate limits fail open (accepted, awaiting initials); Q3 no ClamAV, no CDN (accepted, awaiting initials); Q4 board text screening (finding only); Q5 staging load (no); Q6 J-23 staleness (300 s, PROPOSED); Q7 `audit_log` IP and user agent (accepted, awaiting initials).

**Next:** TC14.1 in a fresh session.

## For phase TC14.1 (6 Nov 2026, load seed, runners and baseline)

**Branch:** `track-c/tc14-perf-security`, cut from main `3835ffa` (no upstream). The phase files name `track-c/tc14-hardening`; the coordinator cut this name instead.

**Built (load tooling only, local):**
- `infra/load/seed-tc14.sql`: 500 synthetic published library designs (5 accepted channels by 3 content kinds, no `ai_concept`, holder-owned clean files with display, thumb, w400, w800 and a private original, `features.licensed_content` on in the throwaway database only); 200 homeowner load members with 50 `studio_hidden` rows each (30 ideas, 20 designs, at random), interests on every axis at the limits and one board of 10 saved design photos; every Track C switch and bucket opened, the OTP limits included.
- `infra/load/members.mjs`: signs the members in through the OTP path the api e2e harness uses, against a second API process whose log is piped into the runner; codes and tokens stay in memory. Shared recorder and the 5% hide pair.
- `infra/load/canvas-feed-run.mjs` (guest, member with hides, member `prefs=2`; page 1, page 3 by cursor, `studio_category`) and `infra/load/library-run.mjs` (library detail, library attribution, mixed Studio feed and its category page, the library branch of find).
- `--members N` on `ideas-run`, `ideas-search-run`, `studio-run`, `studio-find-run` (which also gains `POST /studio/search` when members are on) and `studio-detail-run`: half the requests signed in, kinds ending `_member`, requests per second added.
- `infra/load/explain-canvas-feed.mjs` and `explain-canvas-feed.txt`.

**Baseline:** in `infra/load/README.md`, "Track C hardening baseline (TC14.1)": conditions (Apple M1, 8 cores, 8 GB, PostgreSQL 16.14, one API process, 60 s per level, start load averages), seeded counts, "Assumptions, not measurements" (every count a placeholder for the founder, TC14-Q1), and p50 and p95 for every D-TC-105 route at 1, 5, 10 and 20 clients, guests and members. Every level was reached; 0 errors in every cell.

**Result:** every Studio, search, find, suggest, detail sub-route and library read meets 500 ms p95 at 20 clients, members included (worst 443 ms). Everything that reads the `ideas` order misses at 20 clients: the one feed (1,031 to 1,469 ms), `GET /ideas` (984 to 1,324), Ideas detail (873, 1,045), the Ideas hide pair (610 to 971), Ideas search (1,129 to 1,520) and related (1,255, 1,565). Members miss the feed from 10 clients. The slowest plan is the `ideas` view's two windows over all 34,944 eligible photos (148 ms guest, 180 ms with 50 hides, 200 ms with `prefs=2`; no sort spills).

**Checks:** `pnpm format:check` on the new files; the runners were smoke-run at 2 clients first. No unit or e2e test touched in this phase (load tooling only, not in CI).

**Data:** throwaway database `tatva_tc14load` only; kept for TC14.2 and TC14.3 and dropped at the end of the session with Valkey database 15 flushed. The `tatva` dev data, staging and production were not touched.

## For phase TC14.2 (6 Nov 2026, fixes without a migration and the J-23 decision)

**Changed (query shape only, D-TC-106 lever b; no response shape, no route, no migration):** `apps/api/src/modules/ideas/ideas.query.ts`:
- `detailQuery` runs the `is_main` and position windows over the project's eligible photos only and reads `pro_newest` as one `max` over the professional's eligible photos (the view's own definitions, restricted to the partition they read). One statement 134 ms to 1.9 ms.
- `seedVisibleQuery` (the visibility check of "Not for me" on ideas and of related) reads `ideas_eligible` by primary key. 63 ms to 0.06 ms.
- `relatedQuery` reads its seed row from `ideas_eligible`, so the windows run once. 268 ms to 245 ms.
- Same rows: the row hash of each statement is unchanged on the seed (`infra/load/explain-tc14-fixes.mjs`, `explain-tc14-fixes.txt`), and the frozen suites pass unchanged.

**Levers tried and not applicable:** (a) no index applies (no plan shows a missing one); (c) no sort spills at 8MB; (d) no counters exist. The feed (`feedQuery`) has no shape change that keeps the answer: its order keys are windows over every eligible photo.

**Re-timed at 10 and 20 clients** (`infra/load/README.md`, "TC14.2"): Ideas detail at 20 clients 873 to 316 ms p95 (guest), 1,045 to 448 ms (member), within budget; the Ideas hide pair 971 / 868 to 441 / 373 ms (within; 536 / 511 ms in the search run, where it queues behind search). Related, search, `GET /ideas` and the one feed still miss. Write cost: none.

**J-23 decision (D-TC-106): TRIGGERED.** After levers (b) and (c), `GET /canvas/feed` page 1 is 970 ms p95 for guests and 1,281 ms for members at 20 clients, and `GET /ideas` page 1 is 768 and 1,007 ms, all over 500 ms. TC14.3 builds the feed order set; migration 0035 and seed 027 stay reserved and are used.

**Not fixed here (F-5):** Ideas search and related still miss (search 953 to 1,356 ms, related 863 / 1,074 ms at 20 clients). Next lever MB-11 (stored sort keys for search, a cheaper related candidate set) under D-MB5-10; backlog C-BL-05.

**Checks:** `ideas.e2e` (14), `ideas-search.e2e` (20), `ideas-search-eval.e2e` (41), `canvas-feed.e2e` (9), `member-controls-tc6a.e2e` (14) and `ideas.query.test` (4) pass unchanged; api typecheck and lint of `src/modules/ideas` clean; `pnpm format:check` on the changed files.

## For phase TC14.3 (6 Nov 2026, J-23 feed order keys, triggered in TC14.2)

**Built:**
- `packages/db/migrations/0035_ideas_feed_order.sql`: materialised view `ideas_feed_order` with order keys only (idea id, project id, professional id, `is_main`, `pro_newest`, `published_at`) from the `ideas` view; unique index on the idea id (for `REFRESH ... CONCURRENTLY`) and an index on the feed sort; `refresh_ideas_feed_order()` SECURITY DEFINER, owned by the migration owner, EXECUTE to `tatva_worker` only; SELECT to `tatva_app`. Plain `CREATE INDEX`. No personal data.
- `packages/db/seeds/027_feed_order_settings.sql`: `ideas.feed_order { enabled: false, refresh_seconds: 300 }` (TC14-Q6, PROPOSED), only if absent; settings 73 to 74; the API settings key and schema (`SETTING.ideasFeedOrder`).
- Worker J-23 (`apps/worker/src/jobs/ideas-feed-order.ts`, `main.ts`): on the maintenance queue (concurrency one), every `refresh_seconds` (read at start), after J-10 deletion, the portfolio purge, J-34 licence review and J-35 library expiry, and on demand. Skipped while the switch is off. A failed refresh leaves the last set and retries.
- API: `FeedOrderRefresh` (`apps/api/src/common/jobs/feed-order-refresh.ts`) enqueues one debounced job (shared job id `j23-pending`, 5 s delay) after a portfolio status move (publish, hide, unpublish, including the image remove's status move) and a Studio design publish or hide, only while the switch is on; a lost enqueue is logged, never an error.
- Feed: `feedOrderQuery` pages from the set by its sort index and re-checks every candidate live (LATERAL primary-key lookup of `ideas_eligible`, then the same filters, scope, blocks and hides as `feedQuery`), so a removed, hidden, suspended, blocked or "Not for me" photo leaves at once; only a newly published photo waits up to `refresh_seconds`. `total` (only `thin_supply`) is derived without the count window: exact for a short first page, a capped second read only when the requested page is smaller than the threshold. Switch off runs today's query. No response shape change, no new route, no contracts change.

**Tests:** db migrator 121 (0035 applied, columns, indexes, definer and owner, grants, fresh refresh equals the view; seed 027; settings 74); worker `ideas-feed-order.test.ts` 4 (switch off skips, refresh equals the view, a failed refresh keeps the last set, debounce to one pending job); api `feed-order-tc14.e2e.test.ts` 6 (same pages, cursors and meta as today on a fresh set for both routes, guest and member, with a hide and `prefs=2`; `thin_supply` exact at four thresholds; hidden project, suspended professional, excluded photo, blocked pair and "Not for me" gone on the next request without a refresh; a new photo only after a refresh; switch off is today; publishing enqueues one debounced job). Frozen suites unchanged: `ideas.e2e` 14, `ideas-search.e2e` 20, `canvas-feed.e2e` 9, `member-controls-tc6a.e2e` 14, `portfolio.e2e` 12, `portfolio-images.e2e` 10, `portfolio-access.e2e` 5, `studio.e2e` 15, `studio-admin.e2e` 15; `settings-keys` 66. Typecheck api, worker, db, storage; eslint on every touched file; `pnpm format:check` on the files added.

**Re-timed with the set on** (throwaway database only; `infra/load/README.md` "J-23"): the one feed at 20 clients p95 78 ms guest page 1, 107 ms member, 136 ms `prefs=2`, 179 ms at most (`prefs=2` with a Studio category); `GET /ideas` page 1 139 / 188 ms; room filter 328 / 396 ms. Met at every level. Write cost: a refresh takes 0.78 to 0.80 s alone and 1.2 to 1.5 s under a 20-client run (feed p95 at most 201 ms during it); the publish path adds about 1 ms (3 ms p95).

**Not done, for later phases:** the switch stays off on staging and production until the founder decides (TC14-Q6, Phase 15); turning it on needs a refresh first (the job runs within `refresh_seconds`, or a manual call). The schedule interval is read when the worker starts. Ideas search and related still miss (C-BL-05, MB-11). C-BL-02 stays open until the switch is on and the merged branch is re-timed (TC14.6).

## For phase TC14.4 (6 Nov 2026, security review from code, with tests and fixes)

**Record:** `docs/runbooks/security-review.md` (new, linked from `docs/runbooks/README.md`): 30 rows, each with its routes or files, finding, test and result. **Counts:** pass 23, fixed 2, accepted risk awaiting initials 3 (fail open TC14-Q2; no virus scanner and no CDN TC14-Q3; `audit_log` IP and user agent TC14-Q7), finding with no change 1 (board names, notes and labels not screened, TC14-Q4), not applicable 1 (comments, captions, bios, handles). No "unknown".

**Fixed (smallest change, no key or status change, no route):**
- Uniform 404 (D-TC-110): a malformed board id answered `NOT_FOUND` while an unknown or another member's board answered `BOARD_NOT_FOUND`; the same for export and share ids. `apps/api/src/modules/boards/boards.controller.ts` now takes one pipe per id kind with the code an unknown id of that kind gets (items keep `NOT_FOUND`, as an unknown item).
- Deletion (D-TC-111): the deletion diff found that a lead the person became (`leads.converted_user_id`) kept their name, phone, email and message for ever (J-18 skips converted leads, J-10 never touched leads). `apps/worker/src/jobs/deletion.ts` now erases those fields and drops the link, as J-18 leaves an old lead (a Track A table, fixed here under parallel rule 7).

**New tests:**
- `apps/api/test/rate-limit-coverage.test.ts` (16): walks `RouteCatalogue` for the Track C prefixes and prints each route with its bucket (90 routes); fails on a write route with neither an explicit bucket nor an accepted default with a reason, and on a bucket whose `limits.rate` key is missing; 429 with Retry-After at the limit plus one for 13 member buckets and the guest one-feed bucket.
- `apps/api/test/track-c-404-sweep.e2e.test.ts` (8): unknown, malformed and every hidden state answer alike per route family (Ideas, Studio designs and sub-routes, library designs, categories, boards and their item, export and share ids, shared boards, public images with 6 non-public variant names); a board item whose photo left keeps no file, photo, project or professional id.
- `apps/api/test/track-c-kit.ts`: shared set-up for the Track C hardening suites.
- `apps/worker/test/deletion-diff.test.ts` (3): 34 user-linked columns found from foreign keys and `*user_id` names, every one seeded, J-10 run, zero rows left outside a keep list of 10 columns each with its reason, kept rows free of personal text.
- `packages/storage/src/storage.test.ts` (4): keys hold the file id only; signed reads 300 s, no-store, forced type; the upload policy pins key, type and exact size, 600 s.
- `apps/web/e2e/console-headers.spec.ts` (8 per project, 16): CSP with a fresh nonce, no framing, no indexing and no-store on the 7 Studio and library console pages; signed out goes to sign-in.
- Extended: `studio-library.e2e` (11 refused variant names on both image routes; 19 to 30), `admin-audit-coverage.e2e` (Track C staff write table, writer, reader, reason on every handler, `library.licence_create` read back; 8 to 12), `boards.e2e` (idempotent item add; 44 to 45), worker `media.test` (the pixel cap from the header; 10 to 11).

**Checks:** the suites above pass with a private Valkey on port 6391 (so no other worktree's Valkey databases were touched): api 111 tests in the 5 touched files; `analytics-privacy` 5, `event-coverage` 2, `idempotency-audit` 9, `route-coverage` 3, `admin-rbac-matrix.e2e` 8 unchanged; `boards.e2e`, `board-canvas.e2e` 13, `board-exports.e2e` 5 and `member-controls-tc6a.e2e` 14 after the pipe change; worker `deletion` 7, `deletion-diff` 3, `p8-jobs` 3, `media` 11; storage 11; Playwright `console-headers.spec.ts` 16 on a fresh `next build`. Typecheck api, worker, storage and web; eslint and prettier on every touched file. gitleaks 8.30.1: the branch (3 commits before this one) and the full history (550 commits) clean.

**Backlog:** C-BL-06 (board text screening, TC14-Q4) and C-BL-07 (a saved idea's snapshot keeps the title and professional name after the photo leaves) added to `30-DIAGNOSIS-AND-TRACKS/backlog/TRACK-C.md`.

**Not here:** the list-route eligibility sweep (item 3 for lists) is TC14.6 (`track-c-eligibility-sweep.e2e.test.ts`).

## For phase TC14.5 (6 Nov 2026, accessibility checks and the walk script)

**Built (test level only; the app was not run on the laptop):**
- `apps/mobile/src/lib/a11y-sweep.ts`: walks a rendered tree and reports a pressable with no role, a pressable with no name (no label and no text), a target whose known size plus `hitSlop` is under 44 pt, a caption under a tile image without `numberOfLines` of 1 or 2, and a fixed-height box around text that can still grow. Sizes that come from layout are not known in jest and are left to the walk.
- `apps/mobile/src/lib/a11y-tc14.test.tsx` (23): C-01 one feed, C-02, ST-01, ST-02 (idea and library), ST-03, ST-04, ST-05, B-01, B-02, B-03, B-05 and B-06 in the default, loading, empty (where the screen has one), error and offline states, each checked to show its content before the sweep, which must report nothing; the sweep's own case (it finds each rule on a bad tree); the tile menu and the "Hidden. Undo" toast; reduced motion on the tile press, the Studio entry card and the toast; the five kind tags carry their words on one line.
- `apps/web/e2e/console-focus.spec.ts` (5, desktop; skipped on the phone project): no positive `tabindex`; Tab moves forward through the Studio designs list, categories, library assets and an asset page with a visible focus ring at every stop; the design edit dialog takes focus and never lets it reach the page behind.
- `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC14.md` (DRAFT, 14 steps, F-001 to F-014, estimate 30 to 45 minutes): VoiceOver on the iPhone and TalkBack on the low-end Android over the one feed, "More options", ST-02 both kinds, Save, Share, the project photos, ST-04, ST-05, a board and a shared board; the largest text size on both phones; reduced motion. The build or update number goes in at TC14.7.

**Fixed (in the shared component, once):**
- `Tag` (`components/Display.tsx`): one line (`numberOfLines={1}`), so "Sample", "Licensed", "Tatva editorial", "Product photo" and "Concept" never wrap over a tile photo.
- Avatar initials (`Display.tsx`): `allowFontScaling={false}`; the circle is an image named by its label, and the initials no longer overflow it at large text sizes.
- "How related ideas are chosen" (`ideas/RelatedRail.tsx`): hit slop 12 each side, 24 + 24 = 48 pt (was 40).
- C-02 photo counter "1 of 3" (`ideas/IdeaScreen.tsx`) and the B-02 "No longer available on Tatva" tile (`boards/BoardItemTile.tsx`): bounded lines, so the text stays inside the photo-shaped box.
- Toast (`components/Overlays.tsx`): reads `useReducedMotion` and appears and leaves without its fade when the phone asks for reduced motion.
- `useReducedMotion` (`lib/use-reduced-motion.ts`): a platform or test double that answers nothing counts as full motion instead of throwing.

**Checks:** the whole mobile jest suite after the fixes, 102 suites and 2,016 tests, all pass; `use-reduced-motion.test` 3; mobile typecheck, eslint on every touched file and the token lint clean. Playwright on a fresh `next build`: `console-focus.spec.ts` 5 passed (5 skipped on the phone project), `console-headers.spec.ts` 16 passed. Web typecheck and eslint clean. No simulator, emulator or Metro.

## For phase TC14.6 (6 Nov 2026, regression suites and the final re-time; the full check not run here)

**New regression suites (in the default `vitest run` targets of `@tatva/api`, so `pnpm turbo run test` and CI run them, `ci.yml` "pnpm turbo run test"):**
- `apps/api/test/track-c-eligibility-sweep.e2e.test.ts` (9): a hidden project, a suspended professional, an excluded photo, a removed library asset, an expired licence, a blocked pair both ways and "Not for me" (photo, idea design, library design; that member only), each over 12 list routes and rails: `GET /canvas/feed` with and without `studio_category`, `GET /ideas` with prefs 1 and 2, `POST /ideas/search`, `GET /ideas/:id/related`, `GET /studio/feed`, `POST /studio/search`, `POST /studio/find`, same-maker, and the ST-02 related rails of both kinds. The item is gone and the rest keep their order (a capped rail may fill the freed place from beyond its cap); undone, every list is as before; another member's lists do not change for a block or a hide. Suggestions list words and categories only, never an item. Hidden posts and muted authors: not applicable (Phases 7, 8).
- `apps/api/test/track-c-labels.e2e.test.ts` (12): Studio feed tiles, the one feed, Ideas and the detail attribution carry Sample, Licensed, Product photo, Tatva editorial and the Concept kind from facts only; a stored label that lies is ignored.
- `apps/api/test/library-rights-invariant.e2e.test.ts` (4): no row of `library_designs_eligible` and no served library design without a licence allowing display and commercial use, rows written past the API included; a staff publish of an asset whose licence lacks either is refused (409, only licence reasons), leaves the asset approved and makes no design; with a full licence the same publish succeeds.
- The TC14.4 and TC14.5 suites are in the default targets too: api `rate-limit-coverage`, `track-c-404-sweep`, the extended `admin-audit-coverage`, `studio-library`, `boards`; worker `deletion-diff`, `media`; storage `storage.test`; mobile `a11y-tc14` (jest); web `console-headers` and `console-focus` (the CI "web smoke (Playwright)" job). Counts reconcile: not applicable (Phase 8). Screen-id sweep and OpenAPI drift exist unchanged.

**Fixed (found by the label suite):** the detail attribution of an idea design over a staging sample professional's photo had no tag, while its tile is marked sample (D-FO-01). `studio.service.ts` `attribution` now gives "Sample" for a seed design or a sample professional's photo (D-TC-77 "Sample on seed content"); no key or shape change.

**Re-timed, local, Apple M1, 6 Nov 2026** (`infra/load/README.md` "Final re-time after the TC14.2 to TC14.5 fixes"): the same recipe as TC14.1 on `tatva_tc14load` (35,164 eligible ideas, 500 library designs, 200 members), 60 s at 1, 5, 10, 20 clients, every level reached, 0 errors; start load averages 1.8 to 6.0. Within budget at 20 clients: every Studio and library route, find chips, facet and people, and with `ideas.feed_order` on the one feed (worst 210 ms), `GET /ideas` (worst 332 ms), Ideas detail (87 ms) and every hide pair (at most 77 ms). Misses at 20 clients: with the set off (today's default) the one feed 1,101 to 1,674 ms and `GET /ideas` 996 to 1,350 ms (C-BL-02 stays open until TC14-Q6), Ideas detail and the hide pair for members 537 to 709 ms (queueing behind the feed and search); Ideas search 1,173 to 1,647 ms and related 1,076 / 1,361 ms (C-BL-05, MB-11); `POST /studio/find` text for members 531 ms (405 ms in TC14.1 with no find change; C-BL-08). C-BL-04 not re-timed (not a shipped route). The throwaway databases were dropped, Valkey database 15 flushed and the throwaway environment file deleted.

**Backlog:** C-BL-02 and C-BL-05 updated with these figures (both open); C-BL-08 added.

**Checks:** api 178 tests in the 14 affected files (the three new suites, the TC14.4 suites, `studio`, `studio-detail-tc5`, `studio-library`, `first-open-samples`, `library`, `member-controls-tc6a`, `feed-order-tc14`, `canvas-feed`, `route-coverage`), all pass with a private Valkey; api typecheck and eslint and prettier on every touched file.

**Not run here (step 7):** the whole-repository `pnpm check`. Only one may run at a time across worktrees and the coordinator runs it after this phase; per-package counts against main's TC-6a record come from that run.

## For phase TC14.7 (6 Nov 2026, merge, deploy, update and the walk)

**Check before merge (rebased branch, phase commits TC14.1 to TC14.6, last `81eb75a`):**
- The first `pnpm check` attempt hung when the SSD disconnected at 14:37, which also broke the local PostgreSQL and SeaweedFS. Both were restarted and the check rerun alone.
- `pnpm check`: 36 of 40 tasks green. Counts from the run: core 258, storage 11, tokens 4, contracts 211, ai 43, web 296, design 81, db 165, worker 142 of 142; `test:scripts` pass.
- Mobile: 2,031 of 2,035; 4 tests timed out at 20 s under load, in `ideas-screens`, `portfolio-screens` and `verification-screens`. Those three files rerun alone: 167 of 167 pass. Mobile lint, typecheck and token lint clean.
- API: rerun 1,314 of 1,315; the one failure was a rate-limit test in `admin-verification.e2e` (a file this Part did not touch), which then passed alone, 23 of 23.
- Contracts: no change, so no version taken (main's version stands; Track B then took 0.52.0 with TB-9).

**Merge:** `track-c/tc14-perf-security` into main with `--no-ff` as `de92c82`, in the main checkout, pushed. Migration `0035_ideas_feed_order.sql` and seed `027_feed_order_settings.sql` MERGED in `de92c82`. Track B's TB-9 merge `1c7d4aa` followed with migration 0036.

**CI:** the run on `de92c82` was cancelled by Track B's push of `1c7d4aa`. CI on `1c7d4aa` failed in worker `deletion-diff.test.ts` (this Part's TC14.4 test): TB-9's new `design_assistant_sessions.user_id` was a user-linked column with no seed row. J-10 already removes those rows (the projects are deleted with their owner and the sessions cascade), so the fix was the seed row only. Fix forward `7c75224`; CI on `7c75224`: ci success, images success.

**Staging (on `7c75224`):** api, worker, web, edge and edge-admin SUCCESS; `/healthz` 200; tables `ideas_feed_order` and `design_assistant_sessions` exist; setting `ideas.feed_order` = `{"enabled": false, "refresh_seconds": 300}`, left off (TC14-Q6). Production untouched.

**Smoke on staging** (signed in once with test number 9000000004; code and token never printed):
- `GET /canvas/feed` 200 as guest and member; `GET /studio/feed` 200 for both.
- A Studio detail 200 and its attribution, same-maker and community routes 200.
- Library detail of the pilot design `d7187e90-cdad-4a12-94b0-7d4ef5d4bdc1` 200.
- A random uuid and a malformed id both 404 `STUDIO_DESIGN_NOT_FOUND` with the same body.
- `GET /ideas` 200; a random and a malformed board id both 404 `BOARD_NOT_FOUND` (the TC14.4 fix live); sign out 204.
- Console `/studio` and `/studio/library` on edge-admin: CSP present, `X-Frame-Options: DENY`, `cache-control: no-store`, `x-robots-tag: noindex, nofollow`.

**EAS Update:** channel preview, runtime 0.3.0, message "TC-14: accessibility fixes", update `423dac90-bca6-42c2-9e92-f7beec8c30c8`. TestFlight build 13 and the 0.3.0 APK take it. No simulator.

**Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC14.md` READY, 14 steps (F-001 to F-014); tracker "Tatva accessibility walk", https://claude.ai/artifact/SFQvqWcrzNrpiTaJn5Kyxu (files in `phases/tc14-pages/walk/`; capabilities db, user, assets); a probe mark was written, read back and deleted.

## For phase TC14.8 (staging load, gated)

Not run: local only (TC14-Q5 default). The founder gave no go for an outward-facing load on staging in this session (D-TC-118), so `infra/load/README.md` has no staging table and every figure in it stays labelled local.

## For phase TC14.9 (6 Nov 2026, records)

Records written: `docs/development-phases.md` (TC-14 row), this file, `docs/decision-log.md` ("As built" on D-TC-101 to D-TC-121), `docs/runbooks/security-review.md` (merged, awaiting initials), `infra/load/README.md` (checked; staging line added); in TATVA-DOCS, `05-STATUS-AND-SEQUENCE.md`, `30/report/07-TRACK-C-COMMUNITY.md`, `30/backlog/TRACK-C.md` and `TRACK-B.md`, `30/RESERVATIONS.md`, and the knowledge base (`IMPLEMENTATION_RISKS.md`, `COMMUNITY_SECURITY_AND_MODERATION.md`, `OPEN_QUESTIONS.md` KB-Q-102, `CHANGELOG.md`, `RUN_ORDER.md` step 27). `EXISTING_ARCHITECTURE_AUDIT.md` section 8 unchanged: delivery did not change (no CDN, no storage move).

**Open for the founder:** TC14-Q1 (load assumptions, placeholders) to TC14-Q7. Accepted risks awaiting initials: TC14-Q2 (rate limits fail open), TC14-Q3 (no virus scanner, no CDN), TC14-Q7 (`audit_log` keeps IP and user agent). Finding only: TC14-Q4 (board text screening, C-BL-06). Decision: TC14-Q6 (turning `ideas.feed_order` on; C-BL-02 stays open until then). TC14-Q5: staging load not run.

**Next:** run order step 28 (production release) waits on the founder's launch decision.
