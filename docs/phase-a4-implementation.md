# Phase A4 (Board editor and present): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A4-PLAN.md` (1 Nov 2026, phase 11.0) and its frame audit `phases/.a4-frame-audit.txt` (105 frames of `tatva-board-editor.html` plus 7 A4 frames in `tatva-boards.html`; 88 in scope). Built as Part 11, phases 11.1 to 11.5; checked in 11.6. Prompts: `phases/PART-11/`. Decisions continue as `D-A4-NN` in `docs/decision-log.md` (D-A4-01 to 30 opened in 11.0, all REVIEW).

## Scope

A4 adds B-04 (a one-page canvas editor for a board's owner) and B-07 (present mode with a PDF export, and a read-only view for the person a board is shared with), for phones in portrait. Own photos, Shop materials, rotation, the colour loupe, keyboard shortcuts, landscape and tablet layouts are held back by decision (D-A4-08 to 11, D-A4-21). It needs new phone builds at 0.3.0 (D-A4-07).

| Part 11 phase | What | Status |
|---|---|---|
| 11.0 | Plan, frame audit, decisions D-A4-01 to 30 | DONE (`938d7fc`) |
| 11.1 | Canvas data, contracts, core model, canvas API (T-A01 to T-A09) | IMPLEMENTED |
| 11.2 | Native libraries, app 0.3.0, canvas kit | |
| 11.3 | B-04 editor core | |
| 11.4 | B-04 tray, save, offline, conflict, list view, entry points | |
| 11.5 | B-07 present and the PDF export | |
| 11.6 | Verify, deploy, builds, records | |

## Phase 11.1: canvas data, contracts and API

| Task | What was done | Proof |
|---|---|---|
| T-A01 | Migration `0024_board_canvas.sql`: `board_canvases` (one row per board, version, orientation, background, `placements` jsonb array, CHECKs), `board_exports` (status, options, progress, page count, size, file, failure; one active export per board by a partial unique index), `file_purpose` gains `board_export`, grants as 0015. Seed `017_a4_settings.sql`: `limits.boards` gains `placements_per_canvas` 60, `canvas_large_at` 30, `undo_steps` 50 (PROPOSED, D-A4-06) and `features.board_export` (off, URL 600 s, sweep 30 min, D-A4-13, D-A4-14). Drizzle mirror and `M13_BOARD_CANVAS_TABLES` | `packages/db/src/migrator.test.ts` "0024 board canvas (A4)" (enum value, one canvas per board, CHECKs, one active export, seeds); drift test; settings count 56 |
| T-A02 | `@tatva/core` `canvas.ts`: page units, fit and zoom, pasteboard clamp, outside-the-page, snap lines and snap, equal spacing, align and distribute, default placement, duplicate, proportional and centred resize, crop insets and aspects, layer order, `cleanCanvas` (drop and clamp), reorient, presented placements, position phrase | `packages/core/src/canvas.test.ts` (22 cases) |
| T-A03 | Contracts 0.38.0: `canvas.ts` (placements, `BoardCanvas`, `BoardCanvasView`, `PutBoardCanvas`, conflict details, `CopyBoard`, `SharedBoardCanvas`, export shapes, `BoardExportSetting`), `BoardsLimitsSetting` gains the three keys, four error codes, client events `board_canvas_opened` and `board_presented`, server event `board_canvas_saved`; OpenAPI paths for the canvas, copy, recipient and export routes; CHANGELOG | `canvas.test.ts` (5 cases), `contracts.test.ts` path list; the regenerated document adds schemas and paths, changes only the error code list, and changes no existing path |
| T-A04 | `CanvasService` and routes `GET` and `PUT /boards/:id/canvas`: owner only, `PUT` against `base_version` with a row lock; a stale version answers 409 `BOARD_CANVAS_CONFLICT` with the server canvas and items and writes nothing; placement ids unique, cap from the setting; placements for items not on the board are dropped on write and read (`dropped` count) and every box clamped; `board_canvas_saved` with counts only | `apps/api/test/board-canvas.e2e.test.ts` cases 1 to 6 |
| T-A05 | `POST /boards/:id/copy` (Keep both): idempotent, lock on the member, board limit, name "{name} (copy)" cut to 60, items copied (not shares), cover remapped, the posted canvas (else the stored one) with item ids remapped at version 1, `board_created` | cases 9, 10 |
| T-A06 | `GET /shared-boards/by-conversation/:conversationId/:boardId/canvas`: the B-06 rule moved into `SharesService.resolveShared` and reused, so both routes refuse the same way; owner named as on B-06 | case 11 (participant 200, outsider 404, revoked 404); `boards.e2e.test.ts` B-06 cases unchanged and green |
| T-A07 | Events in the registry with closed props; the export events wait for their emitter in 11.5 (the event coverage test requires one) | `events.test.ts`, `event-coverage.test.ts` |
| T-A08 | J-10: canvases and exports cascade with the boards; export PDFs marked deleted with the AI files (D-A4-20) | `apps/worker/test/deletion.test.ts` board case extended |
| T-A09 | This record | |

Access: reads take a member session in any active or suspended state (a suspended owner gets `read_only: true`); `PUT` and copy need an active member, so a suspended owner gets 403 `ACCOUNT_SUSPENDED` from the guard; another member's board is 404 `BOARD_NOT_FOUND`; a guest 401; every route 404 while `features.boards` is off (case 12); `route-coverage.test.ts` lists the four routes.

### Decisions made in 11.1

- D-A4-31: export analytics are `board_export_requested` (API, on request) and `board_export_delivered` (API, when the phone deletes a ready export after sharing). The worker writes no analytics, so "ready" and "failed" are not events.
- D-A4-32: the export switch is the setting `features.board_export` (not `boards.export`), so staging turns it on through `STAGING_FEATURES` like the other switches; it is not part of `GET /app/flags`.
- D-A4-33: a placement that names an item not on the board (another member's, deleted, or moved) is dropped rather than refused, the same rule as a read.
- D-A4-34: the canvas read carries the board's items in the B-02 `BoardItem` shape (a new route reusing a schema changes no existing response).
- D-A4-35: the recipient route sits under `/shared-boards/by-conversation/...` beside B-06, not under `/boards`.

## For phase 11.2

- Contracts 0.38.0 and `@tatva/core` canvas are built (`pnpm --filter @tatva/core build`, `pnpm --filter @tatva/contracts build`); the app imports `cleanCanvas`, `fitScale`, `snapMove`, `defaultBox` and the rest from `@tatva/core`.
- `BoardCanvasView.limits` gives the placement cap, the large-board point and the undo depth; `export_enabled` and `read_only` drive B-04 and B-07.
- Not pushed: commits stay local until 11.6.
