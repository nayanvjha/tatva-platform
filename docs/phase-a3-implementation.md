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
| 10.2 | Screen gaps B-01, B-02, B-03 (T-C01 to T-E08, T-G01) | PLANNED |
| 10.3 | Screen gaps B-05, B-06, card, Report board, C-04 limits (T-F01 to T-F21) | PLANNED |
| 10.4 | Verify, deploy, update, records | PLANNED |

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

## For phase 10.2

- The app reads limits through a new `lib/boards.ts` call to `GET /boards/limits`, typed by `BoardLimits` from `@tatva/contracts` 0.37.0. If the call fails, keep the refusal path (`BOARD_LIMIT_REACHED`, D-A2-20) as the fallback.
- `boards.used >= boards.limit` is the B-01 board-limit state. The per-board numbers (`items_per_board`, `notes_per_board`, `note_length`) are for B-02 and C-04 "Full ({n} items)" in 10.3.
- The staging API must be live before an EAS update that calls the new route (10.4).
- Local stack: `bash infra/local/up.sh` starts PostgreSQL 16 on 5433 and Valkey. SeaweedFS exits with the starting shell here, so run `weed server` (the command in `up.sh`) as a background task before the e2e suites.
