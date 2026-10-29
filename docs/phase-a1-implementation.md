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
| 8.3 | Home H-10 and H-11 (T11 to T15) | Not started |
| 8.4 | P-10, Account and links (T16 to T20) | Not started |
| 8.5 | Verify, deploy, update, records (T21 to T23) | Not started |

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
