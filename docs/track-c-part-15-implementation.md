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

## For phase TC15.3 (7 Nov 2026, "Real projects only" on the Studio feed and search)

**Why:** D-EV-03. Members could not keep AI concepts, samples and licensed photos out of the Studio; the labels already come from facts, so the filter reads the same facts.

**Database:** `studio_preferences` from 0038. J-10 now deletes the member's row (step 4, beside `studio_hidden` and `user_interests`).

**API (`studio` module):**
- `REAL_ONLY` in `studio.query.ts`, inside the `candidates()` eligibility check when `StudioFilters.realOnly` is set: not `d.is_seed`, not `i.is_sample`, no `ai_output` file, no AI-edited project. The library branch is dropped in the mixed feed and in find. The flag is spread in only when on, so the SQL and the cursor hashes of every other request are byte for byte as before; a cursor from the filtered list is refused by the plain one (400 INVALID_CURSOR) and the reverse.
- `StudioService.realOnly(actor, explicit)`: the request's value, else the member's row, else off. Used by `list`, `feed`, `search` and `find`.
- `GET /studio/preferences` (session, active or suspended) and `PUT /studio/preferences` (session, active, bucket L-STUDIO); 404 while the Studio is off.

**App:** `useRealProjects` in `lib/studio.ts` (one value for ST-01 and ST-03; a member's is read once and written back on change, rolled back if the write fails; a guest's lives in memory and goes with each request); a `Switch` "Real projects only" with its help line under the ST-01 filters and above ST-03's results (designs scope), each change starting the list again; the empty state's action also turns it off. Event `studio_real_projects_toggled`. Copy in `studio/copy.ts` (PROPOSED).

**Tests and results:**
- api: the Part suite TC15.3 block (5 new; 16 in the file): off by default, guests 401 on the preference routes, remembered per member, a bad body 400; facts filtering for that member only, guest per request, the request value winning, `=1` refused; the cursor binding; search and find, remembered and per request, no library item; 404 with the Studio off. `track-c-labels.e2e` 13 passed (1 new: exactly the completed project by a real professional, a design row whose stored label lies still judged by facts, a professional marked sample leaving at once, off equal to the whole feed). `track-c-eligibility-sweep.e2e` 11 passed with two more list routes (the filtered feed and filtered find) under every condition. `studio.e2e`, `studio-find.e2e`, `studio-search.e2e`, `canvas-feed.e2e`, `rate-limit-coverage`, `admin-rbac-matrix.e2e`, `route-coverage` (2 routes added): pass.
- worker: `deletion-diff` and `deletion` 10 passed (the diff now seeds `studio_preferences`).
- contracts: 220 passed (path list gains `/studio/preferences`).
- app: `a11y-tc14` 30 passed (2 new: the member reads, toggles with PUT and the feed asks for it, with the sweep; a guest never stores it); `studio-search-tc4` runs as a guest (auth mocked) and its offline line stays unique; `studio-screens` green.
- Typecheck api, worker, contracts, mobile; eslint and prettier on every touched file.

**Note:** the TC15.1 commit already created `studio_preferences`, so `deletion-diff` fails on that commit alone until this phase seeds and erases it.

## For phase TC15.4 (7 Nov 2026, board text screening, the AI licence gate and AI limits)

**Why:** D-EV-05 (names, notes and labels were not screened, C-BL-06), D-EV-06 (the licence's AI flags were read only by the library module, audit 2.11) and D-EV-07 (`ai.limits` held only the assistant's row, so the gateway skipped the quota for every other capability, D-MB8-03).

**Database:** seed `030_ai_limits_every_capability.sql` (no migration). It inserts `ai.limits` as `{}` if absent, then merges a row for every capability under the stored value, so a key already set wins. Values in the seed's comments, all labelled estimates.

**Core and `@tatva/ai`:** `packages/ai/src/licence.ts`: `libraryAiRefusal(licence, use)` (`features` needs `allowed_ai_features`; `training` is refused always), with its unit test.

**API:**
- `boards.service.ts`: `screen()` (the description's `screenText` rule) on every name through `checkedName` (create, rename, AI moodboard board), on note items (add and edit) and item notes; `canvas.service.ts` `check()` screens every label placement (save and copy with a canvas). 422 BLOCKED_TEXT, never echoed.
- `ai/library-guard.ts`: `libraryAiRefusals(db, fileIds, use)` reads `library_assets` with their licences (a missing licence is a refusal).
- `AiGatewayService.createRun`: right after the preflight, `use: 'training'` and any refused library file answer 422 AI_INPUT_NOT_ALLOWED; only then the owner rule, dedupe, quota and envelope.
- `AiContextService.serialiseBoardContext`: resolves a library item's file through `studio_designs.file_id` and drops it (and so its tags and colours) unless the licence allows AI features.

**App:** B-03 shows "Remove phone numbers and links from the name or description, then save again." on BLOCKED_TEXT (and the description line when there is one); B-02's Add note sheet and the item note sheet show the screen line. Copy in `boards/copy.ts` (PROPOSED).

**Contracts:** `AI_INPUT_NOT_ALLOWED`; `BoardContext` kind `library_design`. OpenAPI regenerated.

**Tests and results:**
- api: the Part suite TC15.4 block (5 new; 21 in the file): names on create and rename, note items on add and edit, a canvas label, each 422 BLOCKED_TEXT without the text; a library file whose licence refuses AI is refused at `createRun`, training refused even with a licence that allows it, an allowed file still meets the owner rule (404); a board's context carries the allowed library file and drops the refused one; a limits row for every capability. With the seeded limits: `ai.e2e`, `ai-brief.e2e`, `ai-share.e2e`, `mb2-foundation.e2e`, `design-assistant.e2e` and the other AI suites, 9 files, 95 passed; `boards.e2e`, `board-canvas.e2e`, `board-exports.e2e`, `member-controls-tc6a.e2e`: pass; `event-coverage`, `analytics-privacy`, `settings-keys`: pass.
- ai: 51 passed (2 new). db `migrator.test.ts`: 130 passed (1 new for seed 030; the 028 case now reads its own key with `toMatchObject`). contracts: 220 passed.
- app: `a11y-tc14` 31 passed (1 new: B-03 with a refused name, swept); with the board, Studio and save-sheet suites, 13 suites, 367 passed.
- Typecheck api, ai, contracts, mobile; eslint and prettier on every touched file.

## Across the Part

**Routes added:** `GET /boards/{id}/extras`, `GET /shared-boards/by-conversation/{conversationId}/{boardId}/extras`, `GET /studio/preferences`, `PUT /studio/preferences`. **Events:** server `board_item_noted` (new); `report_created`, `board_item_added`, `board_item_removed` version 2; client `studio_real_projects_toggled` (new). **Error codes:** `AI_INPUT_NOT_ALLOWED`. **Settings:** no new key; `ai.limits` gains rows (seed 030).

**Not done, for later:** library designs on the canvas, present, PDF, cover and palette; ST-03's switch has no own a11y test beyond the sweep of the default state; TC15.5 (the full check, merge, staging, `ideas.feed_order` on in staging, smoke, EAS update, walk page, records) is the coordinator's.


## For phase TC15.5 (7 Nov 2026, full check, merge, staging, smoke, update and walk)

- **Full check** on the branch rebased onto main `1239518` (TB-10): 37 of 40 tasks green; mobile 2,062 of 2,064 with 2 timeouts in `portfolio-editor.test.tsx` (not touched by this Part; 126 s under load), which then passed alone 62 of 62; turbo stopped before the api suite, which then passed 1,384 of 1,384 (124 files); mobile lint and token lint clean; test:scripts 22 of 22. Other counts: ai 51, contracts 220, core 258, db 174, design 127, storage 11, tokens 4, web 296, worker 142.
- **Merge:** contracts 0.54.0 (`Contracts 0.54.0` commit, CHANGELOG heading renamed, OpenAPI regenerated); `--no-ff` merge `d867fdf` on main, pushed. CI on `d867fdf`: ci success, images success.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS on `d867fdf`; `/healthz` 200; migration 0038 and seed 030 applied by the release.
- **Smoke** (guest, then one sign-in with a test number; code and token never printed): `GET /studio/designs` 50 items, with `real_projects_only=true` 0 items (all staging content is samples, as expected); `GET /studio/feed?real_projects_only=true` 200; `GET /studio/preferences` 401 for a guest, 200 signed in; `PUT /studio/preferences` on, the saved choice filters `GET /studio/designs` (0 items), then restored; a test board: save the pilot library design 201, item note 200, item note with a phone number 422 `BLOCKED_TEXT`, `saved-in?library_design_id` 200, `extras` 200, rename with a link 422 `BLOCKED_TEXT`, board deleted 204; `GET /canvas/feed` 200; sign out 204. Report was not posted on staging (it would put a test case in the real staff queue); it is covered by `trust-organisation-tc15.e2e`.
- **`ideas.feed_order` on in staging (D-EV-08): not done.** It is set with the audited `settings.js set --by <staff email>` command, which needs an active Super admin. No staff account was created and none was used on the founder's behalf. Founder step: `railway ssh --service api --environment staging -- node dist/cli/settings.js set --by <founder staff email> --key ideas.feed_order --value '{"enabled":true,"refresh_seconds":300}' --reason "TC-15 D-EV-08 fast feed on staging"`.
- **EAS update** `f9e33a63-e68d-474f-a687-aafcb3887d9b`, channel preview, runtime 0.3.0.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC15.md` (12 steps), tracker https://claude.ai/artifact/QKzoaHrbNX9yG2VkkFiKBz (db, user, assets; a probe mark written, read and deleted).
