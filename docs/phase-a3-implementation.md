# Phase A3 (Moodboards close-out): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A3-PLAN.md` (30 Oct 2026, phase 10.0) and its frame audit `phases/.a3-frame-audit.txt` (111 frames of `tatva-boards.html` plus 6 board message card frames). Built as Part 10, phases 10.1 to 10.3; checked in 10.4. Prompts: `phases/PART-10/`. Decisions continue as `D-A3-NN` in `docs/decision-log.md` (D-A3-01 to 20 opened in 10.0, all REVIEW).

## Scope

A3 was mostly built by MB-3. Part 10 adds what the app needs to show limits before a refusal, proves the remaining sharing and reporting rules, adds the two missing board events, and brings B-01, B-02, B-03, B-05, B-06 and the board card to the design frame by frame, or records a decision where the build differs on purpose.

Already built (not rebuilt here):
- MB-3 (`docs/phase-mb-3-implementation.md`): boards, items, palette, conversation shares, B-06, the board card, C-04;
- P14 (`docs/phase-14-implementation.md`): reports with target `board` reach the ADM-21 queue (`reports.service.ts` board branch, migration `0023`).

| Part 10 phase | What | Status |
|---|---|---|
| 10.0 | Plan, frame audit (111 + 6 frames), decisions | DONE |
| 10.1 | API and proof (T-A01 to T-A06) | IMPLEMENTED |
| 10.2 | Screen gaps B-01, B-02, B-03 (T-C01 to T-E08, T-G01) | IMPLEMENTED |
| 10.3 | Screen gaps B-05, B-06, card, Report board, C-04 limits (T-F01 to T-F21) | IMPLEMENTED |
| 10.4 | Verify, deploy, update, records | DONE |

## Phase 10.1: API and proof

| Task | What was done | Proof |
|---|---|---|
| T-A01 | This record | |
| T-A02 | `GET /boards/limits` (D-A3-01): `{ boards: { used, limit }, items_per_board, notes_per_board, note_length }`. `used` counts the caller's live boards only (a deleted board frees its place); the rest comes from `limits.boards`. Same access as the other board reads: member session, active or suspended, 404 while `features.boards` is off. Declared before `:id` | `apps/api/test/boards.e2e.test.ts` "boards close-out (A3, phase 10.1)": guest 401, member 200 with own count, suspended 200, a settings change shows, flag off 404; `route-coverage.test.ts` lists the route |
| T-A03 | Sharing into a Closed conversation is refused with `BOARD_SHARE_TARGET_INVALID` (the Declined code), `reason: 'closed'`; no share row and no card. No service change was needed | case "T-A03" |
| T-A04 | A recipient reports a shared board through `POST /reports` (target `board`): 201, and ADM-21 lists it with the owner as subject. The owner gets `SELF_TARGET`, a non-participant 404, and after stop sharing the recipient gets 404. `report_created` carries `target_type: 'board'`; no event props and no queue row carry the board name, the note text or the report note. No service change was needed | cases "T-A04 Report board (D-MB3-11)" |
| T-A05 | `board_share_revoked` (`board_id`, `conversation_id`) from `SharesService.revoke`, written only when the share was live, so a repeat stop is a 204 with no second row. `board_item_removed` (`board_id`, `kind`) from the item delete. Both in the write's transaction (D-A3-19) | cases "T-A05"; `packages/contracts/src/events.test.ts` (registry and the no-PII gate over every prop); `event-coverage.test.ts` finds both emitters |
| T-A06 | Contracts 0.37.0: `BoardLimits`, the two events, the OpenAPI path; CHANGELOG entry | `contracts.test.ts` path list; the regenerated `tatva-api.generated.json` diff only adds (130 lines, no removals) |

No existing response shape changed (D-FO-06). No migration.

## For phase 10.2 (as handed over by 10.1)

- The app reads limits through `lib/boards.ts` (`fetchBoardLimits`), typed by `BoardLimits`; on failure the refusal path stays (D-A2-20).
- The staging API must be live before an EAS update that calls the new route (10.4).
- Local stack: run `weed server` (the command in `up.sh`) as a background task before the e2e suites.

## Phase 10.2: B-01, B-02, B-03

Every test is in `apps/mobile/src/lib/a3-boards.test.tsx`, named after the tatva-boards frame. Shared pieces: `fetchBoardLimits`, the one-visit "shared with" note, `isSignedOut` and the B-03 draft in `lib/boards.ts`; `components/boards/BoardNotices.tsx` (the suspended notice with "See why" to A-17, and the signed-out return); disabled rows in `OverflowMenu`, disabled icon actions in `AppBar`, an optional Dialog body; `onLongPress` and the failed-cover fallback in the kit `BoardCard`; `openCanvasOn` so the Canvas tab can open on Boards.

| Task | Frame | What changed |
|---|---|---|
| T-C01 | B-01 / 200% text, one column | One column from font scale 2 |
| T-C02 | B-01 / Board deleted, Default professional, Refresh failed | Proof tests; the delete dialog only mentions people shared with for a shared board |
| T-C03 | B-01 / Cover failed | A failed cover falls back to the name on that card only |
| T-C04 | B-01 / Guest signed in, returns | "Sign in to make boards. You will come back to Boards."; Canvas opens on Boards after sign-in |
| T-C05 | B-01 / Long name, many boards | Every page loads at once (D-A3-21) |
| T-C06 | B-01 / Long-press action sheet | Long press opens the menu, no haptic (D-A3-14) |
| T-C07 | B-01 and B-02 / Suspended | Warning notice with the frame's line and "See why"; on B-02 under the header |
| T-C08 | B-01 limit | `GET /boards/limits` turns "Create a board" off with the limit line before a refusal |
| T-D01 | B-02 / Add note, keyboard open | "Add note", the privacy helper, counter from 400 of 500, focused (D-A3-27) |
| T-D02 | B-02 / Board deleted elsewhere | "It was deleted on another device."; "Back to boards" secondary |
| T-D03 | B-02 / Board full | "Add note" and "Add a colour" off with "This board is full." from the limits route |
| T-D04 | B-02 / Board overflow | "Add note"; "Add a colour" kept (D-A3-22) |
| T-D05 | B-02 / Cover updated, Filter emptied by a remove, Note added | Proof tests |
| T-D06 | B-02 / Empty board | Share drawn off with "Add something to the board before sharing it."; the body names only what can be added |
| T-D07 | B-02 / Loading | Header from the B-01 copy, eight empty palette chips, four chip skeletons, six masonry slots |
| T-D08 | B-02 / Moved | "Moved to {board}" with Undo, which moves the item back |
| T-D09 | B-02 / Offline | Share drawn off, named "Share board. You're offline" |
| T-D10 | B-02 / Palette info sheet | "Colours on this board" with the strip |
| T-D11 | B-02 / Returned from sharing | "Shared with {name} in Messages." once |
| T-D12 | B-02 / Tile overflow | Titled with the item; "Remove from board" |
| T-D13 | B-02 / Unavailable items | Remove only |
| T-E01 | B-03 / 200% text | Room chips wrap |
| T-E02 | B-03 / Create, keyboard open | Name focused, Done key (D-A3-27) |
| T-E03 | B-03 / Creating, Saving changes | Proof tests; chips off while saving |
| T-E04 | B-03 / Delete, private board | The shared sentence only for a shared board |
| T-E05 | B-03 / Discard changes | Not a danger action, no body |
| T-E06 | B-03 / Edit, private | "Delete board" as a danger row below a Divider |
| T-E07 | B-03 / Edit, shared | "Shared in {n} conversations" (the detail's count, D-A3-13) with "Manage sharing" in the row |
| T-E08 | B-03 / Offline | "You're offline" with "Your typing is kept." |
| T-G01 | B-02 and B-03 / Signed out | A 401 mid-task opens A-03 with the frame's line and returns to the board, or to Boards with the typed name kept (D-A3-23) |

Kept by an earlier decision: "Board created" opens B-02 (D-A3-12); B-01 prints "Shared" (D-A3-13); six-line notes with "More" (D-A3-15).

## Phase 10.3: B-05, B-06, the card, Report board, C-04

| Task | Frame | What changed |
|---|---|---|
| T-F01 | B-05 / All conversations, search | "Choose a conversation" sheet with search and the count; choosing closes it |
| T-F02 | B-05 / Already shared here | Shares first, Tag "Shared", danger "Stop sharing here", "What they'll see" collapsed with "More" |
| T-F03 | B-05 / Conversation closed meanwhile, Loading, Offline, Sending | The closed row turns off with its pill; proof tests |
| T-F04 | B-05 / Disabled conversations | "Declined" and "Closed" pills, "You can't send to this conversation"; a blocked conversation is absent; avatar and category or last message (D-A3-24) |
| T-F05 | B-05 / Private, first time | "What they'll see" and "Preview what they'll see" (D-A3-24) |
| T-F06 | B-05 / Send failed | Banner with "Try again" |
| T-F07 | B-05 / Sent, owner side | M-02 opens on the card; B-02 says so once |
| T-F08 | B-05 / Sent, recipient side; card view only | "Open board" row with a chevron; one image (D-A3-16) |
| T-F09 | B-05 / Stop sharing Dialog | "Stop sharing in this conversation?" with "Keep sharing" |
| T-F10 | B-06 / Blocked, or owner suspended | "Go to Home" added; body kept (D-A3-26) |
| T-F11 | B-06 / Error, Loading | "We couldn't open this board" (B-02 too); header and masonry skeletons |
| T-F12 | B-06 / Owner preview | `/boards/{id}/preview`, a modal "Preview" with the banner, gone items "Not shown to others", no Message or Report (D-A3-25) |
| T-F13 | B-06 / From conversation | Chips over what is visible; no extra line; "Message {owner}" focuses the M-02 composer; the overflow |
| T-F14 | B-06 / Homeowner viewing a professional's board | "Message {owner_name}" in full (D-A3-17) |
| T-F15 | B-06 / Long notes | Three, then "Show all {n} notes" |
| T-F16 | B-06 / Offline | The global A-15 strip; "Last updated" in the meta line; "Open it again when you are back online." |
| T-F17 | B-06 / Report board, Reported | Recipients only; A-22 with target `board`, screen B-06; "Thanks. Our team will review this board."; the MB-3 absence assert replaced (D-MB3-11 closed) |
| T-F18 | B-06 / Unavailable item omitted | The meta count and chips leave gone items out |
| T-F19 | B-06 / Viewer suspended | The notice with "See why"; no Message, no Report |
| T-F20 | C-04 limits | `GET /boards/limits` at open: "Full ({n} items)" and the board-limit banner before a refusal (D-A2-20 closed); `a2-save-sheet.test.tsx` |
| T-F21 | Maestro | `boards-save-share.yaml` gains Report board, the stop-sharing dialog and the new copy; written, not run (D-A3-20) |

Kept by an earlier decision: one card image and no "Updated" caption (D-A3-16); "No longer shared" on a revoked card (D-A3-18). The MB-3 suite (`boards-screens.test.tsx`) was updated where it asserted the old copy, the link section or Report board's absence.

## For phase 10.4

- The app now calls `GET /boards/limits`; publish the EAS update only after staging serves it. An app that meets an older API falls back to the refusal path.
- No native change: an EAS update on channel preview for runtime 0.2.0 is enough.
- The test script should cover: B-05 lands in M-02; the stop-sharing dialog; Report board from the recipient's phone; the owner's preview; C-04 and B-01 at a lowered limit (set by staff, not the founder's real data).

## Phase 10.4: verify, deploy, update, records

**Definition of done (adjusted).** e2e: boards private by default, shared only to the chosen conversation, a revoked share fails closed (MB-3 suite), and the 10.1 cases (limits, Closed, board reports, the two events). J-10 erases a member's boards (`apps/worker/test/deletion.test.ts`, MB-3-T10). Every gap line in `phases/.a3-frame-audit.txt` is fixed with a frame-named test or kept by a decision (D-A3-12 to 27). The Playwright public view and link revocation wait for OD-12. Maestro cannot run here: `boards-save-share.yaml` is updated, and the founder walks `PART-10-TEST-SCRIPT.md` with two people (D-A3-20).

**Checks.** `pnpm check` green: API 866, mobile 1,641, contracts 97, web 263, worker 99, core 186, database 87, ai 12, storage 6, tokens 4 tests; script tests 22 passed, 0 failed. Under full parallel load one older C-04 test (A2 "Board full") failed once and could not be reproduced on its own or in a smaller parallel run; its flush now waits longer, and the serial mobile run was green. The generated OpenAPI against `origin/main` only adds (130 lines, 0 removed): no existing shape changed (D-FO-06).

**CI and staging.** Pushed `a828892..8822cc6`. CI green on the first run of `8822cc6` (lint, typecheck, test, build; web smoke; secret scan; images).

| Service | Staging deployment |
|---|---|
| api | SUCCESS on `8822cc6` |
| worker | SUCCESS on `8822cc6` |
| web | SUCCESS on `8822cc6` |
| edge | SUCCESS on `8822cc6` |
| edge-admin | SUCCESS on `8822cc6` |

**Smoke on staging (31 Oct 2026).** `GET /boards` and `GET /boards/limits` as a guest 401; `GET /app/flags` unchanged (`canvas`, `boards`, `canvas_prefs` on, `ai` off); one sign-in as 9000000001: `GET /boards` 200 and `GET /boards/limits` 200 with `used 1`, `limit 50`, `items_per_board 300`, `notes_per_board 100`, `note_length 500` (the seed); signed out (204). The test code was never printed.

**Phones.** EAS Update group `e4f10c0b-30ae-4034-99d9-3a1a14c04d63`, channel preview, runtime 0.2.0, Android and iOS, from `8822cc6`, published after the staging API served the limits route. It reaches TestFlight build 12, the preview APK and the Play internal build 3. Other sessions' commits in this push: none.

**Founder steps.** Walk `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-10-TEST-SCRIPT.md` with a second person; answer A3-Q1 (limits), A3-Q2 (link sharing, OD-12), A3-Q3 (own photos), A3-Q4 ("Shared in {n} conversations" on B-01); review D-A3-01 to D-A3-27.

## For A4

- B-02 has no "Arrange on canvas", no "View arrangement" on B-06 and no Present: A4 adds them where the frames draw them (the B-02 and B-06 frames already show the rows).
- The owner's preview route (`/boards/{id}/preview`) is the place to add the arrangement view for the owner.
- The B-02 bar menu (D-A3-22) and the item menu are the entry points A4 extends.
