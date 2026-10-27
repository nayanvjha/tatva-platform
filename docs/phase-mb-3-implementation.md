# Phase MB-3 (moodboard core): implementation record

Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/04_MOODBOARD_CORE_PROMPT.md`. Branch `mb-3-boards`, stacked on `mb-2-visual-foundation`, containing `main` at `47ab6fc` (P11 6.3); not merged, not pushed. Decisions `D-MB3-01` to `D-MB3-17`.

## Scope

Private boards for every member behind `features.boards` (off by default, seeded by MB-2). One-tap save of a portfolio photo from the H-34 viewer to the suggested board; boards with ideas, notes and colour swatches; a palette strip of up to 8 named colours from stored image features; share into one conversation as a `board` message card; a read-only shared view for the other participant; stop sharing. With the flag off every board route answers 404 and the app shows nothing of boards.

| Task | What | Status |
|---|---|---|
| MB-3-T01 | Inspection: migrator, P9 send rules, MB-1 kit, MB-2 features and flags, strict clients | DONE |
| MB-3-T02, T03 | `0015_boards.sql`, `0016_board_messages.sql`, seed `009_mb3_settings.sql`, Drizzle mirror, constraint and grant tests | DONE `d67f4a1` |
| MB-3-T04 | Contracts 0.25.0 to 0.26.0 (boards, items, shares, shared board, card payload, ten errors, four server events), OpenAPI regenerated, changelog | DONE `abc280f` |
| MB-3-T05 to T09 | Boards module (CRUD, items, limits, idempotency, suggestion, saved-in), palette, shares, shared view, card in messages, core share rules; e2e cases 1 to 28 plus palette, suggestion, blocks, awaiting reply | DONE `ddb946f` |
| MB-3-T10 | J-10 erases a member's boards; other members' items of their photos read unavailable | DONE `4a638b6` |
| MB-3-T11 | Mobile data layer `lib/boards.ts`, offline copies of B-01 and B-02, `GET /app/flags` hook | DONE `f9bf94e` |
| MB-3-T12 to T15 | Canvas tab, B-01, B-03, B-02, save sheet from H-34, B-05, B-06, board card in M-02 | DONE `7ab2703` |
| MB-3-T16 | Screen tests for every section 9 state, flag-off regression (mobile; API case 8) | DONE `bcacc97` |
| MB-3-T17 | Maestro `boards-save-share.yaml` | WRITTEN, `maestro check-syntax` OK, not run (no simulator, founder rule) `7ec40a9` |
| MB-3-T18 | Staging deploy, flag on staging, TestFlight build | NOT RUN: branch not merged, staging deploys from `main` only (D-RW-14), W1 gate (D-MB3-17). Walk script written: `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-3-TEST-SCRIPT.md` |
| MB-3-T19 | This record, decisions, changelog, 21/14 and 21/08 notes | DONE |

## Migrations and seeds

- `0015_boards.sql`: enums `board_privacy`, `board_item_kind` (8 kinds), `board_share_kind`; tables `boards`, `board_items`, `board_shares` with checks, unique indexes (one idea, product or AI run per board; one active share per board and conversation), triggers and grants (`tatva_ai` reads boards and items); `message_kind` gains `board`; `messages.card jsonb`.
- `0016_board_messages.sql`: `messages_board_ck` and `messages_card_ck`.
- `009_mb3_settings.sql`: `limits.boards` (50 boards, 300 items, 100 notes, 500 characters, 8 colours, merge distance 12) and `limits.rate.boards_write_per_min` 60.

## Routes (all 404 while `features.boards` is off)

`GET/POST /boards`, `GET /boards/suggestion`, `GET /boards/saved-in`, `GET/PATCH/DELETE /boards/{id}`, `POST /boards/{id}/items`, `PATCH/DELETE /boards/{id}/items/{itemId}`, `GET/POST /boards/{id}/shares`, `DELETE /boards/{id}/shares/{shareId}`, `GET /shared-boards/by-conversation/{conversationId}/{boardId}`. Not registered: `GET /shared-boards/{token}` (OD-12).

## App

- `app/(tabs)/canvas.tsx`, `app/boards/index.tsx`, `new.tsx`, `[id]/index.tsx`, `[id]/edit.tsx`, `[id]/share.tsx`, `shared/[id].tsx`; components in `components/boards/`; `components/canvas/SaveToBoard.tsx` drives the MB-1 `SaveSheet`.
- MB-1 kit reused; small additions only: `SaveSheet` resets its view on a new `saveKey`, `PaletteStrip` reads colour names, `BoardMessageCard` gains a `received` state with no delivery line.
- `ImageViewer` gains an optional Save button; `MessageRenderer` registers `board`; the inbox row passes the board title to the preview.

## Deviations from the prompt (all recorded)

- Source check relaxed for erased photos (D-MB3-02), noted in 21/08 A.5.
- Two extra owner routes, `saved-in` and `shares` list (D-MB3-10), noted in 21/08 C.2.
- Save button in the viewer bar, not on page photos (D-MB3-13); B-03 a pushed screen, no cover picker, no drag reorder (D-MB3-14).
- Report board not offered (D-MB3-11); "Find professionals" opens H-31 without a room filter (D-MB3-15).
- FilterChips keep the MB-1 button role rather than radio (the kit is reused unchanged in that respect).

## Checks (26 Oct 2026)

| Command | Result |
|---|---|
| `pnpm check` (worktree root, first and only run) | exit 0; Tasks 32 successful of 32 (10 cached), 6m59.75s; api 544 (62 files), worker 75, web 225, contracts 69, core 120, db 51, storage 6, tokens 4, mobile 1,162 (59 suites), `scripts` node tests 5; token lint clean (mobile, web). No load-only timeouts, so nothing was re-run |
| `pnpm --filter @tatva/contracts openapi && git diff --exit-code packages/contracts/openapi` | no drift |
| `maestro check-syntax apps/mobile/.maestro/boards-save-share.yaml` (Maestro 2.11.0) | OK |

Not run: staging, TestFlight, the Maestro flow itself (D-MB3-17).

## Milestone

Section 13 criteria A1 to A7 have test evidence on the branch. **A8 is the one unmet item: TestFlight walk pending merge and W1.**

## Follow-ups

- Merge `mb-3-boards` (with MB-1 and MB-2) after W1; then staging migrate, `features.boards` on staging only, a TestFlight build, and the founder's walk of MB-3-TEST-SCRIPT; record the build number here.
- P10 or P14: a `board` report target, then "Report board" on B-06 (D-MB3-11).
- H-31 room and style filters, then prefill from "Find professionals for this board".
- Long-press drag reorder on B-02; covers from own photos with `own_photo` (later phase).
- Old installed builds fail to parse a `board` message (D-MB3-03): confirm no tester keeps build 5 or earlier once the flag is on.
