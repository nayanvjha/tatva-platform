# Track C Part 15 (TC-15): trust and organisation fixes

Plan: `TATVA-DOCS/31-STUDIO-EVIDENCE-AND-EXECUTION/06-EXECUTION-PLAN.md` (Part TC-15) and `05-DECISION-REGISTER.md` (D-EV-01 to D-EV-07); gaps from `01-REPOSITORY-AUDIT.md` sections 2.3, 2.6, 2.9 and 2.11. Decisions D-TC-122 onward in `docs/decision-log.md` (REVIEW).

**Branch:** `track-c/tc15-evidence-fixes` in `.wt-track-c`, cut from main `ab67c2d`, no upstream. Nothing pushed, merged or deployed; no `pnpm check` (the coordinator runs the single full check); no simulator.

**Numbers (RESERVATIONS.md):** migration `0038_trust_and_organisation.sql` (every schema change of the Part, D-TC-122) and seed `030`. Contracts under "Unreleased (track C, part 15)", version set at merge.

## For phase TC15.1 (6 Nov 2026, Report and Block on ST-02)

**Why:** D-EV-01. ST-02 showed someone else's content with no way to report it or block the person behind it, unlike every other surface (audit 2.3).

**Database (0038, all of the Part):**
- `report_target` and `moderation_target` gain `library_design`; `board_item_kind` gains `library_design` (used by TC15.2).
- `board_items.studio_design_id` (FK `studio_designs`, SET NULL) and `board_items.item_note` (1 to 280, `board_items_item_note_ck`); `board_items_design_ck` (a design source only on a library item); `board_items_source_ck` rebuilt with the 0015 branches plus `kind::text = 'library_design'`; unique `board_items_design_uq (board_id, studio_design_id)`.
- `studio_preferences (user_id PK, real_projects_only default false, updated_at)` with its trigger; grants app SELECT, INSERT, UPDATE; worker SELECT, DELETE (TC15.3).
- The checks compare `kind::text`, so one transaction is enough (probed locally before writing).
- Drizzle mirror: the three enum values, the two columns, `studioPreferences`, `M18_STUDIO_PREFERENCE_TABLES`.

**Core:** `ReportTarget` and `ReportTargetType` gain `library_design`; `reportTitle` gives "Report this design"; `autoHideOutcome` answers `raise_only` (no member author); `library_design` is hideable by staff.

**API:**
- `POST /reports` resolves `library_design` through `library_designs_eligible` only (404 otherwise, no SELF_TARGET), with `subject_user_id` NULL; the hold code returns early for it.
- Staff: `GET /admin/reports/{id}` has a `library_design` target (design, asset, source name, licence, file, status); a `hide` decision sets the design's file to `removed` (409 when already removed), so the design leaves the Studio and every board; no notice (nobody authored it).
- An idea design is reported as its photo (`portfolio_image`, existing hold and staff path) and Block uses `POST /blocks` with `professional_id` (D-TC-123). No new route.

**Web console:** labels for the new target (queue, Today, case, AI model list), the case panel ("Library design", source, status, the in-place image) and the hide consequences.

**App:** `components/studio/DesignSafety.tsx` (`useDesignSafety`): a "More options" button beside the ST-02 title opens a menu. Idea design: "Report this design" (A-22 on the photo) and "Block or report {first}" (A-22 on the person); an AI concept offers Report only; nothing on one's own design. Library design: "Report this design" only, with the person line left out (`promise: null`). Guests are sent to sign in and return to the design. Thanks toast "Thanks. Our team will review this design." After a report or block the detail reloads (a blocked maker's design reads "no longer available"). `SafetyTarget` gains `library_design`; `useBlockReport` passes an optional `promise`. Copy in `studio/copy.ts` (PROPOSED).

**Contracts:** `ReportTarget` `library_design`; `AdminReportTarget` `library_design`; `report_created`, `board_item_added`, `board_item_removed` version 2.

**Tests and results:**
- api: new `test/trust-organisation-tc15.e2e.test.ts`, TC15.1 block 6 passed (guest 401, subject NULL and severity, 409 REPORT_EXISTS, the version 2 event, 404 for unknown, idea and display-refused ids, three reporters never hold, idea design as its photo, block hides the design for the blocker only, staff case and hide). `reports.e2e`, `admin-reports.e2e`, `safety-sweep.e2e`, `blocks.e2e`, `analytics-privacy`, `event-coverage`, `route-coverage`, `settings-keys`: 8 files, 122 passed. Private Valkey on 6391.
- db `migrator.test.ts`: 129 passed (4 new for 0038; the 0033 enum list now ends in `library_design`).
- core `safety.test.ts`, `admin-ops.test.ts`: 32 passed.
- app `a11y-tc14.test.tsx`: 26 passed (3 new: the idea menu, report body and thanks, both sheets swept; the library menu without Block or the person line; the guest gate).

## For phase TC15.2 (7 Nov 2026, library designs on boards and a note on any item)

**Why:** D-EV-02 (a library design could not be saved; P3 says saving goes to a chosen board) and D-EV-04 (a note on a saved item turns a board into a brief). Closes D-TC-49.

**Database:** nothing new (0038 already holds `board_items.studio_design_id`, `item_note` and the `library_design` kind).

**API (`boards` module, now importing `LibraryModule`):**
- `POST /boards/{id}/items` `{ kind: "library_design", design_id }`: the design must pass the library reader (`library_designs_eligible`); 404 BOARD_ITEM_SOURCE_UNAVAILABLE otherwise; 409 BOARD_ITEM_EXISTS for the same design on the board; the snapshot keeps title, source name, placeholder and size; the save suggestion uses the design's room; `board_item_added` with `kind: "library_design"`.
- `loadItems` (the lists behind `BoardDetail`, `SharedBoardDetail` and the canvas) leaves library items out (D-FO-06); `loadItem` keeps them, with `state` from the same rule, so add, move, reorder and remove work on them. Board copy carries `studio_design_id` and `item_note`. Moving checks the design duplicate on the target board.
- New `GET /boards/{id}/extras` (owner) and `GET /shared-boards/by-conversation/{conversationId}/{boardId}/extras` (the B-06 rule): `readExtras` in `views.ts` lists the library items in board order, each resolved through `LibraryReader.designs` (null design and `unavailable` when not eligible), and every item note.
- `PATCH /boards/{id}/items/{itemId}` `item_note`: screened like the board description (`screenText`, 422 BLOCKED_TEXT), null or empty clears; event `board_item_noted` (kind and `has_note` only).
- `GET /boards/saved-in?library_design_id=`; `GET /studio/designs/{id}/community` `saved` now true for a library design on one of the viewer's boards (`studioLibrarySavedQuery`).

**Contracts:** as the CHANGELOG entry; new module `board-extras.ts` (it imports `studio.ts`, which sits above `boards.ts`, so the shapes could not live in `boards.ts` without a cycle). OpenAPI regenerated; the path list test gains the two routes.

**App:**
- ST-02 library: a Save button (while boards are on) opens C-04 with `libraryDesignId`; "Saved" once saved this visit.
- `SaveToBoard`: a target is a photo or a library design (`keyOf`); saved-in, add, unsave (through `/extras`) and the board-full rules work for both; `idea_saved` stays for photos only (the server event counts library saves).
- `lib/boards.ts`: `extras`, `sharedExtras`, `savedInLibrary`, `findLibraryItem`, `libraryAsItem`, `mergeLibraryItems`.
- B-02: reads `/extras` beside the board (a failed read leaves both out), merges library designs into the masonry in board order (counted under Ideas), opens them on ST-02, offers Move, reorder and Remove with Undo, and "Add a note" or "Edit note" on every tile; the note sheet (280, counter near the end, privacy helper) shows the BLOCKED_TEXT line. The note sits under the tile caption (two lines, its own accessibility label). B-06 draws the same library tiles and notes.
- Copy in `boards/copy.ts` (PROPOSED).

**Tests and results:**
- api: the Part suite TC15.2 block (5 new; 11 in the file): save once, kept out of `BoardDetail`, counted, listed on `/extras`, saved-in, `community.saved`, the version 2 event; unknown, idea and display-refused designs refused; notes set, ordered, edited, screened (phone, `https://`, `www.`), 281 refused, cleared, events without text; a removed asset reads `unavailable` with its snapshot and back to `ok`; extras owner-only and the B-06 404. `track-c-eligibility-sweep` 11 passed (2 new: removed asset and staff takedown read `unavailable` on a board; the expired licence too); `library-rights-invariant` 5 passed (1 new: refused adds and a row written past the API resolve to `unavailable`). `boards.e2e`, `board-canvas.e2e`, `board-exports.e2e`, `member-controls-tc6a.e2e`, `studio-detail-tc5.e2e`, `studio-library.e2e`, `track-c-404-sweep.e2e`, `ai.e2e`, `route-coverage`, `event-coverage`, `analytics-privacy`, `rate-limit-coverage`, `idempotency-audit`: 13 files, 194 passed after the route list order fix.
- contracts: 21 files, 220 passed.
- app: `a11y-tc14` 28 passed (2 new: library Save body and sweep; B-02 library tile, note line, note sheet sweep, PATCH body and the BLOCKED_TEXT line); `studio-library` and `studio-detail-tc5` pass after `studio-library` now expects Save (D-TC-49 closed); with `a2-save-sheet`, `a3-boards`, `a4-editor-screens`, `boards-screens`, `boards`, `member-controls-tc6a`, `pro-boards-block`, `studio-screens`, `studio-search-tc4`: 12 suites green.
- Typecheck api, contracts, mobile; eslint and prettier on every touched file.

**Not done:** library designs on the canvas (B-04), present, PDF, the board cover and palette; the C-04 sheet head shows the library photo but no source line.

