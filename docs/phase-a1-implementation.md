# Phase A1 (Home hub and navigation): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A1-PLAN.md` (29 Oct 2026, phase 8.0) and its frame list `phases/.a1-design-frames.txt`. Built as Part 8, phases 8.1 to 8.4; checked in 8.5. Prompts: `phases/PART-8/`. Decisions continue as `D-A1-NN` in `docs/decision-log.md` (D-A1-01 to 21 opened in 8.0, all REVIEW).

## Scope

The homeowner's Home reflects everything they can pick up (conversations, boards, AI designs). The shell matches prompt 70 for every surface that exists. With every `features.*` switch off, the app is exactly the core MVP.

- **In:**
  - `GET /home/continue` and the Home rules in `@tatva/core`;
  - the bars per role, the leading professional avatar and chip, and `CartAction` in the kit;
  - the H-10 Design with AI band and the H-11 continue rows;
  - the P-10 boards half of "Your purchases and boards";
  - the A-09 AI row move and the `/ai/designs/[id]` route;
  - the flags-off regression;
  - staging and an EAS Update.
- **Out (deferred, D-A1-17 to 20):**
  - Shop and the Discover segments (A5);
  - cart, orders and addresses (A6, A7);
  - "Draft with AI" on P-10 (A10);
  - `/b/[token]` (OD-12);
  - universal links.

| Part 8 phase | What | Status |
|---|---|---|
| 8.1 | Contracts and the continue API (T01 to T05) | IMPLEMENTED |
| 8.2 | Navigation frame (T06 to T10) | IMPLEMENTED |
| 8.3 | Home H-10 and H-11 (T11 to T15) | IMPLEMENTED |
| 8.4 | P-10, Account and links (T16 to T20) | IMPLEMENTED |
| 8.5 | Verify, deploy, update, records (T21 to T23) | DONE |

## Phase 8.1 (29 October 2026): contracts and the continue API

- **Contract (T02).** `packages/contracts/src/home.ts`: `HomeContinue` and `HOME_CONTINUE_LIMITS`. The limits are 2 conversations, 4 boards and 4 AI designs; H-11 shows at most 4 rows with at most 2 conversations, so boards and AI designs can fill the rest.
  - Each source is `{ status: 'ok', items }` or `{ status: 'failed' }`. Boards and AI designs can also be `{ status: 'off' }`; conversations are core and are never off.
  - `has_continuable` is the D-70-3 answer over the sources that answered.
  - Strict, like every other contract.
  - The OpenAPI document gains `/home/continue` and the `HomeContinue` schema and nothing else. `/home`, `/app/flags` and `/me/badges` are unchanged, checked by diffing the generated document against `b04847e`.
  - Contracts 0.35.0, with a CHANGELOG entry.
- **Rules (T03).** `packages/core/src/home-continue.ts`:
  - `hasContinuable`: a failed or off source never counts.
  - `isAiGenerating`: queued, running, partial.
  - `isContinuableAiRun`: generating, failed, or done with at least one kept concept.
  - `orderContinueRows`: rows that need you first, then by time across sources, ties in arrival order, capped at four rows with at most two conversations.
  - The app uses these in 8.3; the API uses `hasContinuable`.
- **API (T04, T05).** `apps/api/src/modules/home/`: `HomeModule`, `HomeContinueController` (`GET /home/continue`, homeowner, `@Access` like `GET /home`, L-29 default) and `HomeContinueService`.
  - **Sources and switches:** it reads `features.boards` and `features.ai` first, and a switched-off source is never read. Each source runs on its own; a throw becomes `failed`, with a log line that names the source only.
  - **Reads:**
    - `PublicService.recentConversations` (taken out of `home()`, same query);
    - `BoardsService.recentWithItems`: own, live, at least one item, by `last_edited_at` on `boards_owner_idx`;
    - `AiRunsService.recentForHome`: `isContinuableAiRun` written as SQL, on `ai_runs_user_idx`. It shares a new `summaries()` mapper with `list`.
  - **Module wiring:** `BoardsModule` now exports `BoardsService` and `AiModule` exports `AiRunsService`. The Home module depends on discovery, boards and AI; none of them depends on Home.
  - No migration: both reads use existing owner indexes.
- **Tests.**
  - `packages/contracts/src/home.test.ts` (3): ok, failed and off; conversations never off; caps and extra keys refused. The pinned path list in `contracts.test.ts` gains `/home/continue`.
  - `packages/core/src/home-continue.test.ts` (7).
  - `apps/api/test/home-continue.e2e.test.ts` (9):
    - 401 signed out, 403 `ROLE_REQUIRED` for a professional;
    - a new homeowner has nothing to continue;
    - an empty board, a cancelled run and a finished run with nothing kept do not count;
    - a board with items and continuable runs do count, newest first;
    - IDOR in both directions;
    - deleted boards and runs are left out;
    - with both switches off, both sources answer `off` and do not count;
    - one source forced to fail still gives 200 with the others intact;
    - no phone number or email in the body.
  - `route-coverage.test.ts` pins `GET /api/v1/home/continue session`.
  - The suites touched by the refactors still pass: `discovery-public` 18, `ai` 17, `boards` 32.
- **Decisions.** No new rows. D-A1-04 is applied as written. The source limits (2, 4, 4) follow 70.2's caps and are recorded here, not invented: 4 is the H-11 row cap.

### For phase 8.2

- No API work is needed for the navigation frame.
- **Shapes for 8.3:**
  - Home reads `GET /home/continue` with `HomeContinue` from `@tatva/contracts`, ordered with `orderContinueRows`.
  - The `needsYou` mapping:
    - conversation: `unread_count > 0`;
    - AI design: `isAiGenerating(status)` or `status === 'failed'`;
    - board: never.
  - The `at` mapping: conversation `last_message_at ?? created_at`, board `last_edited_at`, AI design `created_at`.
- `GET /home` still sets `is_first_run` from conversations only, for installed builds. New builds should use `has_continuable`.

- **Also in 8.1.** `apps/api/test/saved-sql.test.ts` pinned the a07 weekly-active row count at 1. Its homeowner events are 100 to 72 hours old, so on a Thursday they span two calendar weeks and a07 answers 2 rows. The expected count now follows the same week boundary in SQL. It was a Part 7 test that depended on the weekday, not an A1 change.

## Phase 8.2 (29 October 2026): navigation frame

- **Bars (T06).** `app/(tabs)/_layout.tsx`: the guest "Sign in" tab uses `LogIn` (70.4: never a lock); a signed-in Account keeps `UserRound`. The routes and their visibility are unchanged; the comment now lists the 70.4 bars and says Canvas follows its switches (D-A1-16).
- **Root header (T07).** `components/AppBar.tsx`: the root variant with an `avatar` now leads with it (D-70-2, D-A1-08), then the new `status` slot (the verification chip until verified) or else the wordmark. The avatar is no longer drawn last. P-10 (`components/home/ProfessionalHome.tsx`) and Portfolio (`app/(tabs)/portfolio.tsx`) pass the chip as `status` instead of `trailing`. Discover, Canvas and Messages get avatar then wordmark through `useRootBar`. The chip stays on P-10 and Portfolio only (D-A1-22). Homeowner and guest roots are unchanged (wordmark leading).
- **Cart (T08).** `components/CartAction.ts`: `cartAction(lines, onPress)` returns the 70.5 action (`ShoppingBag`, "Cart, 1 item" or "Cart, n items", the badge capped at "9+") or null at 0 lines. `IconButton` and `AppBarAction` gain `badgeCap`. It is shown in the kit gallery (`app/dev/kit.tsx`: 2 lines, 12 lines as "9+", and the professional header with the chip) and rendered by no screen (D-A1-09).
- **Role switch.** Already the first row under the identity for dual-role accounts (`(tabs)/account.tsx`, `{identity}{switchRow}{body}`) and in no header; nothing changed.
- **Tests.**
  - `components/cart-action.test.tsx` (3): absent at 0 lines, singular and plural labels, "9" then "9+", and press.
  - `components/account-avatar.test.tsx`: 4 added. The professional bar's label order runs Account, then Tatva, then Notifications. The chip replaces the wordmark and follows the avatar. There are never more than two trailing actions, and the homeowner leads with the wordmark.
  - `lib/tab-bar-roles.test.tsx` (6):
    - the visible tabs in order for guest, homeowner and professional, with the switches off and on;
    - guest `LogIn` against `UserRound`;
    - the professional `account` route is kept but hidden;
    - only Messages carries a badge;
    - never more than five tabs (D-A1-23).
  - `lib/tab-bar-hidden.test.ts` (3): `app/(tabs)` holds exactly the six tab roots plus the layout; the board editors, AI and Canvas search routes live outside it; no tab root uses `TaskScreen`, while task routes do.
  - `lib/flags-off.test.tsx` (5, extended in 8.3 and 8.4):
    - no Canvas tab for guest, homeowner or professional;
    - the Canvas route redirects to Discover;
    - no Design with AI entry.
- **Decisions.** D-A1-22 (chip placement) and D-A1-23 (the bar width check), both REVIEW.

### For phase 8.3

- `AppBar` root takes `avatar` (leading) and `status`; homeowner Home keeps the wordmark and the bell (`HomeownerHome.tsx`). For A6, `cartAction` slots in before the bell when a line count exists.
- Extend `lib/flags-off.test.tsx` with H-10 and H-11 with every switch off: no Design with AI band, no board or AI design rows, and the switch on conversations only.

## Phase 8.3 (29 October 2026): Home H-10 and H-11

- **Data (T11).** `lib/discovery.ts`: `discoveryApi.homeContinue` (`GET /home/continue`, schema `HomeContinue`, screen id H-11). `HomeownerHome` reads it with `usePublicRead('home:continue', ...)`, so it gets the offline cache, "Last updated", and a kept copy when a refresh fails. Pull to refresh and returning to Home reread both `/home` and `/home/continue`.
- **Switch (T12).** H-11 shows when `has_continuable` is true (D-70-3, D-A1-04). While the continue read is loading, or after it failed with nothing on the phone, the conversations `GET /home` carries decide, as before A1. With both reads failed, Home is H-10 with the rail error (D-A1-25). The greeting takes title-1 and the doors their Small sizes whenever H-11 shows.
- **Design with AI band (T13).**
  - **Tile:** `FeatureTile` gains `after`, which splits the photograph into a before and a generated after half with the scrim AITag. The link name ends with "Made with AI".
  - **Photographs:** `assets/home/ai-before.jpg` and `ai-after.jpg`, taken from the design set's reference photography (D-A1-27).
  - **Layout:** the "Shop not launched" composition. Professionals Lead, then Canvas full width when Canvas or boards is on, then the band when `features.ai` is on.
  - **Line:** `aiBandLine` reads `GET /ai/status` (only while `features.ai` is on, again on each return to Home).
    - Offline gives "Needs a connection.".
    - Off, paused or no redesign capability gives "Not available right now.".
    - "You've used this month's designs. They renew on {date}." appears only with `remaining` 0 and a `reset_at`.
    - Otherwise, and while the status is unknown, it gives "Photograph your room and explore concepts to discuss with a professional." (D-A1-05, D-A1-28).
  - **Press:** the band pushes AI-01 (`/ai`); AI-01 explains any state.
- **H-11 rows (T14).** `components/home/ContinueList.tsx`: `continueRows` maps the three sources onto `orderContinueRows` from `@tatva/core`.
  - **Order:** needs you first (unread conversations; AI designs generating or failed), then newest. At most four rows and two conversations.
  - **Rows:** `ConversationRow` opens M-02 from H-11. The `BoardCard` row opens B-02 with the new `opens` label "{name}, board, {n} items" (the save-sheet row says "Save to ..."). An AI design row has a wand thumbnail, the title from `CAPABILITY_NAME`, the neutral AITag and a line: "Saved {date}", "Generating" (D-A1-24) or "Didn't finish. Try again.".
  - **Opening an AI design:** done and partial open AI-10 at that design; generating and failed open AI-01 (D-A1-26).
  - **Failed source:** one line ("Boards couldn't load. Try again.", "AI designs couldn't load. Try again.", "Messages couldn't load. Try again.", D-A1-14) with a tertiary "Try again" that rereads the continue sources.
  - **Stale copy:** a refresh that fails while a copy is shown adds "Last updated {time}" and "We couldn't refresh. Try again.".
- **Screen ids (T15).** For a homeowner, `app/(tabs)/home.tsx` now records nothing. `HomeownerHome` records H-11 or H-10 once it knows which face it shows. `screen-ids.test.tsx` lists `HomeownerHome.tsx` as a second recorder for `(tabs)/home`.
- **Tests.**
  - `lib/home-h11.test.tsx` (19):
    - **Band:** absent with the flag off, and `/ai/status` is never asked then. On: the band's line, the tag in its name, and the push to AI-01. Unavailable in four forms; the limit only with real values; no invented limit; a failed status check keeps the default line; tile order without Shop.
    - **H-11:** a board alone makes H-11 and records H-11; nothing to continue records H-10; four mixed rows in order, with the fifth dropped; the AI row's tag, line and open; generating and failed rows; a failed source with "Try again" rereading; a failed continue read falling back to the `/home` conversations; offline with the cached copy; with every switch off, no board or AI rows and no Canvas door or band.
  - The existing `home-h10.test.tsx` (14) still passes. It does not serve `/home/continue`, so it exercises the fallback.
  - The canvas component suites pass with the `opens` row label.
- **Not built.** These frames are left out:
  - "Nothing cached" (D-A1-25);
  - "Generating, n of m ready" (D-A1-24);
  - the "Cart has items" and "Urgent order first" frames (A6, A7).
  - The 200 percent text and 360 or 430 widths are not measured in jest; the founder sees them on the phone.
- **Decisions.** D-A1-24 to D-A1-28, all REVIEW.

### For phase 8.4

- AI-10 does not read `focus` yet: H-11 already pushes `/ai/history?focus={id}`, and 8.4 makes AI-10 scroll to and open that design, and adds `/ai/designs/[id]` routing to the same place.
- The P-10 boards block can reuse `BoardCard variant="row" opens`.

## Phase 8.4 (29 October 2026): P-10, Account and links

- **P-10 (T16).** `P10_SLOTS` gains `purchases` after `counts`; `ai` (Draft with AI) is still reserved for A10 (D-A1-19).
  - **Block:** `components/home/ProBoardsBlock.tsx` has `useProBoard` (reads the B-01 list through `loadBoardList`, so it has the offline cache) and `ProBoardsBlock`.
  - **Content:** under "Your purchases and boards" it shows the most recently edited board with items as the opening `BoardCard` row, then "All boards", which goes to Canvas (D-A1-15, D-A1-30).
  - **When it shows:** never while `features.boards` is off (no read), while loading, or with no board that has items. A failed read gives "Boards couldn't load. Try again.".
  - **Refresh:** pull to refresh and returning to P-10 read it again.
- **A-09 (T17).** `(tabs)/account.tsx` splits the AI rows (D-A1-07):
  - "AI processing" stays in the Privacy group;
  - "My AI designs" (homeowner) follows the locality row in "You";
  - "My AI designs and drafts" (professional) follows "Edit profile" in "Your profile";
  - both rows only while `features.ai` is on.
  - The dual-role switch row was already first. Orders and Addresses wait for A6 and A7.
- **AI-10 focus (T18).** `app/ai/history.tsx` passes `focus` to `AiHistory`. The design leads its group and is drawn selected (`surface.selected`, `accessibilityState.selected`) (D-A1-29).
- **Links (T18, T19).**
  - **New route:** `app/ai/designs/[id].tsx` with `components/ai/AiDesignLink.tsx` reads `GET /ai/runs/{id}`. Done or partial replaces itself with AI-10 at that design; generating or failed goes to AI-01 (D-A1-26).
  - **Not found:** `AI_RUN_NOT_FOUND` (missing, deleted or another person's) gives "This is no longer available." with "Go to My AI designs".
  - **Other failures:** any other failure gives an error with Try again.
  - **Signed out:** the person signs in and returns to the link.
  - **Switched off:** with `features.ai` off, the AI layout sends the link to Discover (MB-8).
  - **Role mismatch:** no role dialog (D-A1-31).
  - **Return paths:** `isReturnPath` now accepts `/ideas/{uuid}`, `/boards/{uuid}` and `/ai/designs/{uuid}` (D-A1-32).
  - **Routing:** Expo Router matches `tatva://ideas/{id}` and `tatva://boards/{id}` to their existing routes. `lib/links.ts` handles links out of the app only, so it was not changed.
  - **Screen id:** `lib/screen-ids.ts` maps `ai/designs/[id]` to AI-10.
  - Universal links, `/b/`, `/shop/` and `/orders/` are untouched (D-A1-20).
- **Tests.**
  - `lib/pro-boards-block.test.tsx` (4): off (no read); no board with items; the right board, which opens, plus "All boards"; failure, then Try again.
  - `lib/ai-flags.test.tsx`: the Account row order with AI on.
  - `lib/ai-screens.test.tsx`: AI-10 focus (lead and selected).
  - `lib/ai-design-link.test.tsx` (7): done; generating; not found; offline then retry; signed out; the route files exist; return paths.
  - `lib/home-screens.test.tsx` unchanged and passing. With the switch off the purchases slot is not drawn, so its slot order tests still hold.
  - `lib/flags-off.test.tsx` points to where each flags-off surface is proved.
- **Decisions.** D-A1-29 to D-A1-32, all REVIEW.

### For phase 8.5

- Everything for A1 is on local `main`, not pushed: 8.0 `9afb3e4`, 8.1 `86113bd`, 8.2 `96b5bce`, 8.3 `e14c66c`, and the 8.4 commit. Other sessions also committed on main in between (`7427835`, `951f4d5`, Play Store and Android sign-in fixes). They go out with the push, so their changes reach staging and the phones too.
- **Nothing native changed:** no new dependency and no `app.config.ts` change. The two new JPEGs are bundled assets, so an EAS Update carries them (D-A1-12).
- **Staging check:** `GET /home/continue` is new; `GET /home`, `/app/flags` and `/me/badges` are unchanged.

## Phase 8.5 (29 October 2026): verify, deploy, update the phones, records

- **Definition of done (adjusted, D-A1-21).** Every check below is green and runs in jest, the API e2e suites and CI. The roadmap's Maestro flows and on-device link tests are replaced by these tests and the founder's walk, because the app never runs on this laptop.
  - the bars per role (`tab-bar-roles`);
  - the flags-off regression (`flags-off`, plus the Home, P-10 and A-09 cases named in it);
  - the H-10 and H-11 frame tests (`home-h11`);
  - the continue route's RBAC, IDOR and partial-failure e2e (`home-continue.e2e`);
  - the link tests (`ai-design-link`).
- **Full check (`pnpm check`, 8.4 commit):** 36 of 36 tasks.

  | Package | Tests |
  |---|---|
  | mobile | 1512 in 80 suites |
  | api | 852 |
  | web | 263 |
  | core | 186 |
  | worker | 99 |
  | contracts | 97 |
  | db | 87 |
  | ai | 12 |
  | storage | 6 |
  | tokens | 4 |

- **Compatibility.** The generated OpenAPI against `origin/main` before the push adds `/home/continue` and `HomeContinue`; no existing path or schema changed. So build 12 and the Part 7 APK keep working against the new API.
- **Push and CI.**
  - **The push:** `c58c0be..c69d945` carried the A1 commits and three local commits from the Play Store session (`b04847e`, `7427835`, `951f4d5`).
  - **First CI run failed:** the known role race (`pg_authid_rolname_index`). Fixed at the source in `627dd22` (D-A1-33).
  - **Second run failed:** the saved SQL a02 count, a week-boundary dependency like a07's (fixed in `167648d`, D-A1-35).
  - **Third run (`167648d`):** every job green, Playwright web smoke included.
- **Staging (Railway, `167648d`).**

  | Service | Status |
  |---|---|
  | api | SUCCESS ("applied: none", no migration in A1) |
  | worker | SUCCESS |
  | web | SUCCESS |
  | edge | SUCCESS |
  | edge-admin | SUCCESS |

- **Smoke (29 Oct 2026).**
  - **Signed out:** `health/ready` 200, `GET /home/continue` 401, `GET /home` 401, `GET /app/flags` 200 with `{"canvas":true,"boards":true,"canvas_prefs":true,"ai":false}` (unchanged shape).
  - **Signed in, test homeowner 9000000001:**
    - `GET /home` 200 with the same six keys as before;
    - `GET /home/continue` 200 with conversations `ok` (1), boards `ok` (1), ai_designs `off` and `has_continuable` true;
    - `GET /me/badges` 200 with the same three keys.
  - **Other test numbers:** 9000000002 and 9000000003 had no active role on staging, so the test script asks the founder to finish their set-up first.
- **Phones.** EAS Update group `d0f1b851-2138-47e4-9311-0deda630ff1c`, channel preview, runtime 0.2.0, Android and iOS, from `167648d` (D-A1-34). No new build. TestFlight build 12 and the Part 7 APK pick it up on the second launch.
- **Staging switches.** `STAGING_FEATURES=features.canvas,features.boards,features.canvas_prefs`; `features.ai` stays off (D-FO-05). On staging the founder sees the Canvas door, board rows on H-11 and the P-10 boards block. The Design with AI band, AI rows and `/ai/designs/{id}` are proved only by tests until MVP-D-003.
- **Records.**
  - `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-8-TEST-SCRIPT.md`;
  - `docs/development-phases.md` (A1 row);
  - `05-STATUS-AND-SEQUENCE.md` (A0 PARTLY, A1 READY FOR FOUNDER TEST);
  - decision log D-A1-33 to D-A1-35.

### Founder steps

1. Close and reopen the app twice on both phones, then walk `PART-8-TEST-SCRIPT.md`.
2. Finish set-up on 9000000002 or 9000000003 for the professional parts of the walk.
3. Answer the 32 REVIEW rows D-A1-01 to D-A1-32 (the main ones are listed in the hand-back).
4. For A5: the seller model. For A6: the payments provider (B-2). For A10: the AI provider (MVP-D-003) and counsel.

### For the next part

- **Home:** `HomeSlot` and `HomeTiles` are where A5 adds the Shop pair tile. `GET /home/continue` gains an `orders` source with A7, as a new optional key behind a contracts bump, never a change to an existing key (D-FO-06).
- **Header:** `cartAction(lines, onPress)` goes before the bell once A6 has a line count.
- **Professional home:** `P10_SLOTS` keeps `ai` for A10, and `purchases` takes the order half with A7.
