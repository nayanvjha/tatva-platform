# Phase A2 (Canvas and Ideas close-out): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A2-PLAN.md` (29 Oct 2026, phase 9.0) and its frame audit `phases/.a2-frame-audit.txt`. Built as Part 9, phases 9.1 and 9.2; checked in 9.3. Prompts: `phases/PART-9/`. Decisions continue as `D-A2-NN` in `docs/decision-log.md` (D-A2-01 to 19 opened in 9.0, all REVIEW).

## Scope

A2 was mostly built by the moodboard phases. Part 9 proves every A2 rule with a test and brings C-01 to C-04 to the design frame by frame, or records a decision where the build differs on purpose.

Already built (not rebuilt here):
- MB-3 (`docs/phase-mb-3-implementation.md`): boards and the C-04 save sheet;
- MB-4 (`phase-mb-4-implementation.md`): the `ideas` view, `GET /ideas`, detail, C-01, C-02, P-14 tagging;
- MB-5 (`phase-mb-5-implementation.md`): `POST /ideas/search`, related ideas, C-03;
- MB-6 (`phase-mb-6-implementation.md`): styles and staff exclusion;
- MB-7 (`phase-mb-7-implementation.md`): Canvas preferences and the Canvas events.

| Part 9 phase | What | Status |
|---|---|---|
| 9.0 | Plan, frame audit (84 frames), decisions | DONE |
| 9.1 | Proof and analytics (T-A01 to T-A09) | IMPLEMENTED |
| 9.2 | Screen gaps (T-C01 to T-G03) | IMPLEMENTED |
| 9.3 | Verify, deploy, update, records | DONE |

## Phase 9.1: proof and analytics

| Task | What was done | Proof |
|---|---|---|
| T-A01 | This record | |
| T-A02 to T-A05 | The eligibility sweep gains a photo whose file scan is `pending`, one whose scan is `blocked` (the schema's scan states are `pending`, `clean`, `blocked`), a project deleted through the owner's `DELETE` route (a deleted project cannot stay `published`, `portfolio_deleted_ck`), a `tatva_owned` file of a professional who is not a sample, and an `ai_output` file (D-A2-19). Each runs against the feed, search, related (404 and absent from the rail) and detail (the unknown-id 404). No view change was needed: all five were already refused | `apps/api/test/ideas.e2e.test.ts` cases "2 to 12", "MB-5", "13" |
| T-A06 | Guests on `GET /ideas/{id}` and `/related` are limited by IP through the route buckets (D-A2-06) | case "17b": 429 `RATE_LIMITED` with `Retry-After` on both; a member is unaffected |
| T-A07 | `ideas_filter_applied` (counts per group, `pairs_only`, `with_text`) from the C-03 sheet on apply; `ideas_end_reached` (`scope`, `pages`) from C-01 and search results when the last page arrives after scrolling | `packages/contracts/src/events.test.ts` (registry, no-PII gate over every prop); `apps/mobile/src/lib/ideas-screens.test.tsx` "A2 analytics and the Message path" (props parsed against the strict catalogue; the room value never appears) |
| T-A08 | `CreateConversation.origin` (`'idea'`), copied to `enquiry_created` (schema version 2). C-02's Message opens `/messages/new/{slug}?from=idea&idea={id}` (ids only); M-03 sends `origin: 'idea'` only for a well-formed idea id. The guest sign-in return path stays the bare M-03 path (`isReturnPath`) | `apps/api/test/conversations.e2e.test.ts` "records an enquiry started from an idea"; `enquiry-screens.test.tsx` two origin tests; `ideas-screens.test.tsx` "C-02 Message opens M-03" |
| T-A09 | Contracts 0.36.0, CHANGELOG, OpenAPI regenerated (one optional request property) | CI OpenAPI diff |

A difference from the plan: `ideas_filter_applied` carries counts for every group in one event, not one `filter_kind` per event, because the sheet applies all groups at once.

### Event names (D-A2-04, for the analytics spec and W1)

| Ideas study | Built |
|---|---|
| `idea_opened` | `idea_opened` (client) |
| `idea_saved` | `idea_saved` (client), `board_item_added` (server) |
| `idea_unsaved`, `idea_moved` | the board item events |
| `ideas_search_performed` | `ideas_search_submitted` (client), `ideas_search_results` (server) |
| `ideas_filter_applied` | `ideas_filter_applied` (client, 9.1) |
| `ideas_end_reached` | `ideas_end_reached` (client, 9.1) |

## For phase 9.2 (written at the end of 9.1)

- The screen tasks are in `A2-PLAN.md` section 11 (T-C01 to T-G03), each from a gap line of `.a2-frame-audit.txt`.
- The C-02 Message route already carries the idea id (T-A08); T-D07 adds the M-03 draft line from it.
- `ideas_end_reached` fires from `IdeasFeed.more()`; T-C01 must keep that test green.

## Phase 9.2: screen gaps

Every gap line of `.a2-frame-audit.txt` is fixed with a test named after its frame, or kept by a decision (D-A2-09 to 17 from 9.0, D-A2-20 to 30 here).

| Screen | Tasks | Tests |
|---|---|---|
| C-01 | T-C01 next page "Loading more ideas" and "Couldn't load more ideas." with "Try again" for that page only; T-C02 "Browse professionals for {rooms}" (D-A2-29); T-C03 filtered empty state with the search-x icon and both buttons side by side; T-C04 the hero stacks at 360; T-G01 a guest's "Create a board" asks "Sign in to make a board" and returns to `/canvas` (D-A2-26) | `src/lib/a2-canvas-search.test.tsx` ("C-01 / ..." and "Guest, C-01 hero") |
| C-02 | T-D01 "This idea is no longer available on Tatva." with "Back to Canvas"; T-D02 "We couldn't load this idea." with "Try again"; T-D03 loading keeps the action bar (D-A2-27); T-D04 description folds after five lines; T-D05 "Colours in this photo" removed (D-A2-16); T-D06 "After: " and "Before: "; T-D07 M-03 draft "Hi {first}, I saw your project '{title}' on Tatva." (D-A2-13, D-A2-21); T-D08 "Canvas" after three nested ideas (`?depth=n`); T-D09 the action bar stacks at text size 2x; T-D10 overflow without a visible title (D-A2-22); T-D11 proof tests | `src/lib/a2-idea-detail.test.tsx` ("C-02 / ..."), `enquiry-screens.test.tsx` (M-03 draft) |
| C-03 | T-E01 "Rooms" and "Styles"; T-E02 numbered result lines (D-A2-23); T-E03 "Remove {Group}: {value}"; T-E04 the no-results copy with "Clear search"; T-E05 "We couldn't search right now."; T-E06 "Too many searches in a short time. Wait a minute and try again."; T-E07 "Some filters weren't valid and were cleared." (D-A2-25); T-E08 the style and area limit warnings (D-A2-24); T-E09 "Filters, {n} selected"; T-E10 the long-number refusal as an alert; T-E11 the sheet's offline banner and disabled button; T-E12 one POST per submit (`ideasSearchSession.set(state, first)` and `takeFirst`); T-E13 proof tests | `src/lib/a2-canvas-search.test.tsx` ("C-03 / ...") |
| C-04 | T-F01 footer removed (D-A2-17); T-F02 no counter, "Not now" only on first save (D-A2-28); T-F03 name focused and prefilled with the room; T-F04 "Create and save" disabled while empty; T-F05 "Board created and saved: {name}" and refreshed counts; T-F06 and T-F07 the board limits (D-A2-20); T-F08 neutral offline banner; T-F09 row skeletons after 300 ms; T-F10 the info icon; T-F11 the "See board" toast; T-G02 the guest save path | `src/lib/a2-save-sheet.test.tsx` ("C-04 / ..." and "guest save path (C-02 / C-04)") |

The guest save path: Save on C-02 as a guest starts sign-in with "Sign in to make boards and save ideas." and `/ideas/{id}`, which `isReturnPath` allows (D-A1-32), so the person lands back on the idea. `apps/mobile/.maestro/ideas-browse.yaml` taps Save as a guest and checks the prompt, for when Maestro runs in CI (D-A2-18).

Frame strings not matched, each recorded: "Last updated" and the cached photo while C-02 loads (D-A2-27); the 128 pt stacked bar height (the buttons stack at their own height); the anchored menu (D-A2-22); the room word "Living" where the server's chip does not use it (D-A2-23).

## For phase 9.3

- JavaScript only; no native change, so an EAS Update on channel preview reaches build 12, the preview APK and the Play internal build 3.
- Contracts 0.36.0 changes one request (optional `origin`); no response shape changed.
- The test script should walk the new strings above, the guest paths, and the board limit after one refusal (D-A2-20).

## Phase 9.3: verify, deploy, update, records

**Definition of done (adjusted).** The eligibility sweep runs across all four endpoints with the 9.1 cases; the guest save path is proved in jest; every gap line in the frame audit is fixed with a test or kept by a decision. The Maestro flow and the low-end Android scroll check cannot run on this laptop: the founder does the scroll check on a real phone (D-A2-18), and p95 at 20 clients is MB-11's (D-A2-08).

**Checks.** `pnpm check` green before each commit: API 854, mobile 1,577, contracts 97, web 263, worker 99, core 186, database 87 tests. The generated OpenAPI against `origin/main` adds one optional request property (`CreateConversation.origin`) and changes no response.

**CI and staging.** The first CI run of `0b39ca5` failed one Playwright test unrelated to Part 9 (ADM-21 keyboard, a hydration race); fixed forward in `6724723` (D-A2-32). CI green on `6724723`.

| Service | Staging deployment |
|---|---|
| api | SUCCESS on `6724723` |
| worker | SUCCESS on `6724723` |
| web | SUCCESS on `6724723` |
| edge | SUCCESS on `6724723` |
| edge-admin | SUCCESS on `6724723` |

**Smoke on staging (30 Oct 2026).** `GET /ideas` as a guest 200; `POST /ideas/search` with six digits 400; `GET /ideas/{random uuid}` 404; `GET /app/flags` unchanged (`canvas`, `boards`, `canvas_prefs` on, `ai` off); one sign-in as 9000000001, `GET /ideas` 200 with 20 ideas, then signed out. The test code was never printed.

**Phones.** EAS Update group `27b36a28-5ee3-40e9-b91c-6be2e897f147`, channel preview, runtime 0.2.0, both platforms, from `6724723` (D-A2-31). It reaches TestFlight build 12, the preview APK and the Play internal build 3. Other sessions' commits in this push: none (main had none beyond Part 9 since `3a4cd78`).

**Founder steps.** Walk `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-9-TEST-SCRIPT.md` on both phones, including the scroll check on the lowest-end Android phone; approve the style list, then publish it in the console; decide colour and material; name two raters; review D-A2-01 to D-A2-32 and the four questions in `A2-PLAN.md`.

## For A3

- Boards and C-04 are aligned to the Canvas frames; A3 (Moodboards close-out) should audit `tatva-boards.html` the same way, frame by frame.
- C-04 learns board limits only from a refusal (D-A2-20); sending `limits.boards` to the app needs a new route.
- The M-02 draft from an idea (D-A2-21) and link sharing (OD-12, D-A2-15) are open.
