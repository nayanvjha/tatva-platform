# Phase A4 (Board editor and present): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A4-PLAN.md` (1 Nov 2026, phase 11.0) and its frame audit `phases/.a4-frame-audit.txt` (105 frames of `tatva-board-editor.html` plus 7 A4 frames in `tatva-boards.html`; 88 in scope). Built as Part 11, phases 11.1 to 11.5; checked in 11.6. Prompts: `phases/PART-11/`. Decisions continue as `D-A4-NN` in `docs/decision-log.md` (D-A4-01 to 30 opened in 11.0, all REVIEW).

## Scope

A4 adds B-04 (a one-page canvas editor for a board's owner) and B-07 (present mode with a PDF export, and a read-only view for the person a board is shared with), for phones in portrait. Own photos, Shop materials, rotation, the colour loupe, keyboard shortcuts, landscape and tablet layouts are held back by decision (D-A4-08 to 11, D-A4-21). It needs new phone builds at 0.3.0 (D-A4-07).

| Part 11 phase | What | Status |
|---|---|---|
| 11.0 | Plan, frame audit, decisions D-A4-01 to 30 | DONE (`938d7fc`) |
| 11.1 | Canvas data, contracts, core model, canvas API (T-A01 to T-A09) | IMPLEMENTED |
| 11.2 | Native libraries, app 0.3.0, canvas kit (T-A10 to T-A14) | IMPLEMENTED |
| 11.3 | B-04 editor core (T-A15 to T-A17) | IMPLEMENTED |
| 11.4 | B-04 tray, save, offline, conflict, list view, entry points (T-A18 to T-A21) | IMPLEMENTED |
| 11.5 | B-07 present and the PDF export (T-A22 to T-A25) | IMPLEMENTED |
| 11.6 | Verify, deploy, builds, records (T-A26 to T-A28) | DONE |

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

## Phase 11.2: native foundation and the canvas kit

| Task | What was done | Proof |
|---|---|---|
| T-A10 | `npx expo install react-native-gesture-handler expo-haptics expo-sharing` (SDK 57: ~2.32.0, ~57.0.3, ~57.0.24); `GestureHandlerRootView` around the root layout; the handler's `jestSetup` and mocks for haptics and sharing in `jest.setup.ts`; app version 0.3.0, so runtime 0.3.0 (D-A4-07). Reanimated is not added (D-A4-37) and the expo-sharing config plugin is not added (D-A4-38) | `app-config.test.ts` (0.3.0, no expo-sharing plugin); `expo-doctor` |
| T-A11 | Android compile build on EAS (preview profile) | Build id in the 11.2 hand-back |
| T-A12 | `components/editor/BoardCanvas.tsx`: the page on its ground (three backgrounds), placements at page units times the scale, edit mode with the pasteboard (outside items dimmed to 60 percent with "Outside the page"), present and thumb modes clipped to the page; the selection frame (2 bronze, Ivory on Charcoal with a bronze hairline), eight handles or four corners on small items, guides, the readout, the group box, the undo flash; screen reader names ("AI design, Warm minimal concept, Made with AI. Top right of the page, 200 by 200, layer 2 of 5.") and the ten custom actions; the page "Page, portrait, ivory, 5 items" with "Open list view" | `components/editor/editor-kit.test.tsx` (BoardCanvas, 11 cases) |
| T-A13 | Item faces: image with crop insets (the full image dimmed while cropping), the AITag pinned to the visible bottom-start corner and collapsing to the wand under 96 points (also on an AI placeholder while its image is missing), note card with the "More in the note" fold, colour swatch with name and hex, text label in Spectral 500 or IBM Plex Sans at the type-scale sizes, unavailable ("No longer available on Tatva") and failed ("Image didn't load") placeholders (D-A4-40). Canvas colours, the 13 named colours and the label sizes come from `@tatva/tokens` through `theme` (`canvasColor`, `NAMED_COLOURS`, `CANVAS_TYPE`) | same file; token lint clean |
| T-A14 | `CanvasToolbar` (labels always shown, 44 targets, active in bronze, disabled), `EditorTopBar` (Done, name over status as a polite live region, Undo, Redo, More options; Read-only with a lock and no Undo or Redo); the gallery section "Board editor" (`EditorKit`) | `editor-kit.test.tsx` (toolbar 1, top bar 3) |

Also in 11.2, as pure functions with tests (used by 11.3 and 11.4): the editor reducer (`lib/editor/reducer.ts`), the gesture rules (`lib/editor/gestures.ts`) and the save machine (`lib/editor/save.ts`): `src/lib/a4-editor-reducer.test.ts` (26 cases) and `src/lib/a4-save-machine.test.ts` (6 cases).

### Decisions made in 11.2

- D-A4-37: no react-native-reanimated. Gestures use react-native-gesture-handler with callbacks on the JavaScript thread and React state for the live preview; one native library fewer for the new build. Revisit if the founder's low-end Android check finds dragging slow.
- D-A4-38: the expo-sharing config plugin is not added. It only creates an iOS share-into extension (a new target that needs its own signing); sharing a PDF out needs no plugin.

## Phases 11.3 and 11.4: B-04 and the entry points

Built together, because the first-open frame (11.3) needs the tray (11.4) and every save state needs the core.

| Task | What was done | Proof |
|---|---|---|
| T-A15 | Editor reducer: place, select, select several, move, set box, crop, arrange, align (page or each other), distribute, duplicate, remove, reset size, keep proportions, captions, label edits, background, orientation, undo and redo capped at `undo_steps` with the changed placement flashed | `a4-editor-reducer.test.ts` (every action with its undo and redo, the cap) |
| T-A16 | Gesture rules as pure functions (4 point tap, edge guard, one and two finger intents, handles for small items, corner resize, side resize, side crop, snap with guides once each, zoom around the fingers) and the gesture layer `CanvasViewport` (gesture-handler pan, pinch, tap and double tap; a light haptic on each new guide; the zoom readout "Fit page" or "{n}%" toggling Fit page and 100 percent) | `a4-editor-reducer.test.ts` "gesture rules" (8 cases); the layer itself is checked on the phones (no simulator here) |
| T-A17 | `BoardEditorScreen` at `boards/[id]/canvas` (screen id B-04, full-screen modal rising over B-02): top bar, banners, Select several bar, crop bar, toolbars (four tools with nothing selected, Edit set for notes, labels and swatches, the several set), Arrange, Align, More, More options, Page and background, How the canvas works, the read-only and error states, Large text, Large board, the cap Toast, Removed with Undo | `a4-editor-screens.test.tsx` "B-04 editor core" (33 frame tests) |
| T-A18 | Add tray (Board items with "On the page", Note, Colour, Text), the no-items empty state, note creation through the items route then placement, the colour picker (13 named colours from the tokens, hex with error and preview, name), the text sheet (two fonts, Eyebrow only for Plex, four inks, three alignments), editing a note or label | `a4-editor-screens.test.tsx` "B-04 tray, saving and list view" |
| T-A19 | `use-canvas-editor`: load with the phone copy (`canvas-store`, documents directory, no expiry), every change kept on the phone, autosave about 1 s later against the version, offline "Saved on this phone" and sync on reconnect, retries 2 s, 5 s, 15 s with the Banner from the third, conflict Dialog with the three choices (Keep both posts the phone's canvas to the copy route), the "removed on another device" Banner, Session expired Dialog | `a4-save-machine.test.ts` (6) and the save, offline, conflict and session frames |
| T-A20 | List view (layer order top first, Page row last, "Canvas view" back), row action sheets Move, Size, Crop, Layer, Align with announcements; screen reader custom actions on each placement and "Open list view" on the page; the switch-access walk | the list view frames and "Switch access walkthrough" |
| T-A21 | B-02: sticky "Arrange on canvas" or "Open canvas", the same row in "Take this board further" (now shown to professional owners too, without "Find professionals"), the canvas thumbnail drawn on the phone, the one-time coach line, overflow "Present" (disabled with "Arrange the board on canvas first"); B-03: the delete sentence names the canvas layout and the phone copy is forgotten; B-01: the first-board tip; B-06: "View arrangement" when the shared board has one | `a3-boards.test.tsx` "A4 entry points" (8); the 127 existing board tests unchanged and green |

### Decisions made in 11.3 and 11.4

- D-A4-39: "Board has no items" reads "Add a note or a colour, or save ideas to the board first." (the sheet offers a photo and a material, which are not built).
- D-A4-40: the unavailable placeholder reads "No longer available on Tatva" (the sheet's short form, made long like B-02 and Sources) and the failed image reads "Image didn't load" (the sheet draws the icon only).
- D-A4-41: a placement's default screen reader action selects it, like a tap; a second activation of a selected note or label opens its edit sheet.
- D-A4-42: a colour swatch on the canvas has "Edit" disabled: the item route cannot change a swatch, so a different colour is a new swatch.
- D-A4-43: B-02 shows "Take this board further" to professional owners as well (with only the canvas row); the coach line is dismissed for good on this phone (secure store).
- D-A4-44: the first-board tip shows when `GET /boards/limits` after a create reports one board.
- D-A4-45: B-06 shows "View arrangement" only when the shared board has a placement on the page.
- D-A4-46: after an expired session, sign-in returns to B-02 (D-A3-23); the kept canvas is saved when B-04 opens again.

## Phase 11.5: B-07 present and the PDF export

| Task | What was done | Proof |
|---|---|---|
| T-A22 | `ExportsService` and routes `POST /boards/:id/exports` (owner, active, `features.board_export` on, else 404; one active export per board, a second request answers 200 with it; `board_export_requested`), `GET /boards/:id/exports/:exportId` (status, progress, pages, size, file name, and a signed URL for `url_ttl_seconds` once ready), `DELETE` (cancels, or deletes the ready PDF: object removed, file marked deleted, row gone, `board_export_delivered`). New BullMQ queue `exports` in the API (`EXPORT_JOBS`); `Storage.signedRead` takes a life | `apps/api/test/board-exports.e2e.test.ts` (5 cases); route coverage; event coverage |
| T-A23 | J-25 in the worker (`jobs/board-export.ts`, `exports/board-pdf.ts`): items read with the B-02 source rule and blocks, images cropped with sharp to two pixels per point, the PDF drawn with pdf-lib and the embedded Spectral 500 and IBM Plex Sans 400 and 500 (page units are A4 points), page 1 with the AI tag and "Concept. Not to scale.", the footer "{board} · {owner} · Made on Tatva · {date}", Sources pages in the prompt's sections and wording with live profile links and no badge, the closing date line and the counsel placeholder; progress per image; a cancelled export leaves nothing; the sweep every 15 minutes removes exports older than `sweep_after_minutes` | `apps/worker/test/board-export.test.ts` (5 cases: AI tag with no switch, a two-page PDF parsed back with page sizes, the drawn text, no unavailable professional's name, nothing off the page, notes left out on request, the sweep, crop size, file name and India date) |
| T-A24 | `PresentScreen` at `boards/[id]/present` and `boards/shared/[id]/present` (screen id B-07, full-screen modal fading in; `boards/shared/[id].tsx` moved to `shared/[id]/index.tsx`): the page on its ground, chrome hiding after 4000 ms except with a screen reader, Board and Sources by the labels, Sources in the prompt's wording, the source chip, the recipient's read-only variant, Nothing arranged, Loading images, image failed, the first-time hint, opening from the phone copy when offline | `src/lib/a4-present-screens.test.tsx` (22 cases) |
| T-A25 | Export sheet: options, image warning, Preparing with the progress bar and "Adding images, {n} of {m}" (a polite live region), Stop preparing? Dialog, ready with "Share PDF" (download to the cache, the system share sheet, the local copy deleted, `DELETE` called), "PDF shared", failed with Try again, offline disabled | same file |

### Decisions made in 11.5

- D-A4-47: work from a professional who is no longer listed reads "No longer available on Tatva" in the PDF and B-07, the same rule as B-02 (the "no longer listed" line exists in the renderer for when the source rule can tell the two apart).
- D-A4-48: the worker's `PUBLIC_WEB_URL` (new, default `https://tatva.in`) builds the live profile links in the PDF until the production domain is decided (OD-12).
- D-A4-49: an export PDF is stored with moderation status `approved`: it is drawn only from approved public content and the owner's own notes, and `files_not_moderated_ck` allows `not_applicable` only for the 0006 purposes.
- D-A4-50: "Include notes" off leaves notes out of page 1 and the Sources pages.
- D-A4-51: B-07 shows six Sources rows per page; the PDF paginates by height.
- D-A4-52: the B-07 first-time hint shows once per app session (the sheet says once per person; nothing is stored).
- D-A4-53: the source chip appears for ideas only; products and AI designs gain theirs with A5 and A9.

## Phase 11.6: verify, deploy, builds, records

**Definition of done (adjusted by the plan):**
- reducer unit tests for every edit action: `a4-editor-reducer.test.ts` (26 cases, every action with its undo and redo, the cap, the gesture rules);
- e2e for save, conflict, keep both and the recipient read: `board-canvas.e2e.test.ts` (13); exports: `board-exports.e2e.test.ts` (5);
- the J-25 integration test: `apps/worker/test/board-export.test.ts` (5);
- every in-scope frame of `.a4-frame-audit.txt` has its test: B-04 61 in `a4-editor-screens.test.tsx`, B-07 22 in `a4-present-screens.test.tsx` (the "PDF, two pages" frame is the worker test), the 7 entry frames in `a3-boards.test.tsx` "A4 entry points" (8 tests);
- the manual check on two phones and the 30-item low-end Android check are the founder's walk (`phases/PART-11-TEST-SCRIPT.md`).

**Checks:** `pnpm check` green before the 11.5 commit (one account-settings jest file timed out under the full parallel run and passed alone, 35 of 35; the API and script suites then ran on their own: API 885, script tests 22 passed, 0 failed). Package counts:

| Package | Tests |
|---|---|
| API | 885 |
| Mobile | 1,779 |
| Contracts | 102 |
| Web | 263 |
| Worker | 104 |
| Core | 208 |
| Database | 91 |

**Compatibility:** the generated OpenAPI against origin/main adds 5 paths (81 against 76) and changes one existing schema, `ErrorEnvelope`, by the four new error codes; no existing path changed; `GET /app/flags` keys unchanged on staging (`canvas, boards, canvas_prefs, ai`).

**Push and CI:** pushed `99f4617`; its first CI run failed only the secret scan (gitleaks read the B-02 coach key name as an API key, D-A4-54); fixed forward with `261a557` (a line allowlist). CI on `261a557`: lint, typecheck, test, build; secret scan; AI evaluation; workflows; web smoke, all green.

**Staging (`261a557`):**

| Service | Status |
|---|---|
| api | SUCCESS (migration `0024` applied, seed `017_a4_settings.sql`, "staging features on: features.board_export") |
| worker | SUCCESS |
| web | SUCCESS |
| edge | SUCCESS |
| edge-admin | SUCCESS |

`STAGING_FEATURES` on the api service gained `features.board_export` (D-A4-32), set with `--skip-deploys` so the CI deploy picked it up.

**Smoke on staging** (one sign-in as 9000000001; the test code, token and signed URL never printed): guest canvas 401; app flags unchanged; a scratch board with a note; canvas version 0 with export on; a save to version 1; a stale save 409 `BOARD_CANVAS_CONFLICT`; an export 202 queued, then ready with 2 pages (17,658 bytes) made by J-25 on the staging worker; the signed URL served `application/pdf` starting `%PDF-`; delete 204, then 404; the board deleted and its canvas 404; logout 204.

**Phone builds (0.3.0, runtime 0.3.0):**
- Android compile build in 11.2: `12081c36-6d29-4dd9-bb16-14cb8f64b011`, FINISHED (from `8571910`).
- iPhone: TestFlight build 13, `2ccb22c7-c13e-4631-854d-db9bf331f119`, FINISHED, auto-submitted (submission `6192eb11-b5a2-4847-810f-d81d989bfbcf`, scheduled; its TestFlight processing is not visible from here).
- Android: preview APK `a3423a84-041f-46a0-9e9b-cb3914b1d1db`, FINISHED (version code 2).
- Both from `99f4617`; `261a557` changed only the secret-scan config and docs.
- TestFlight build 12 and the old APK stay on runtime 0.2.0 with the Part 10 update `e4f10c0b`; no Part 11 JavaScript reaches them.

**Other sessions' commits in this push:** none (origin/main was `e3c9ec8`).

## Founder steps

1. Install TestFlight build 13 and the new APK; walk `phases/PART-11-TEST-SCRIPT.md` (two people for section F).
2. On a low-end Android phone, a 30-item canvas for 10 minutes (D-A4-37: no reanimated).
3. Answer A4-Q1 to A4-Q6 (`TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-11/02` section 4).
4. Review D-A4-01 to D-A4-54.

## For A5

- `ItemPlacement` already carries products: A5 adds `product` items and their face (price never on the canvas; dated price on the Sources page and in the PDF, prompt 62.2). The Materials tab and material swatches (D-A4-11) go with it.
- The PDF's Sources section "Products and materials" and the `not_sold` face are waiting for product data.
