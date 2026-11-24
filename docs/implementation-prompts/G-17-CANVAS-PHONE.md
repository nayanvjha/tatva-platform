# G-17: Canvas on the phone

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-17-canvas-phone` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-17` |
| Depends on | G-15 (canvas comments, versions, roles); G-13 (scene model in `packages/core`, canvas tables, A4 board migration) |
| Gate | none. A new native module (for example Reanimated) needs a new TestFlight and Android build, which runs only when the founder asks |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect no migration (G-13 owns the tables), possibly one seed for the phone flag, contracts minor bump only if a contract changes |
| Flags | `features.canvas_phone`, seeded off, on for local and staging only. While off, the phone keeps the A4 board editor exactly as today |
| Docs to read | `docs/09_CANVAS.md` sections 3, 9, 13, 14, 15; `docs/06_APPLICATION.md`; `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-54, TD-55; `docs/testing/TEST_STRATEGY.md` section 3 (G-17 row); `docs/15_QA_DEPLOYMENT.md` section 7 (phone walk); G-13 and G-15 records |

## 1. Objective
A homeowner or professional opens any canvas on the phone and can pan, zoom, select, move, resize, rotate, duplicate and delete elements, use frames, text, notes, images and product cards, read and reply to comments, and present frames. The phone renders the same scene model and saves through the same API as the web. Existing A4 boards open as canvases with one A4 frame once the flag is on, with nothing lost.

## 2. Inspect first
- Phone A4 editor: `apps/mobile/src/components/editor/BoardEditorScreen.tsx`, `CanvasViewport.tsx`, `BoardCanvas.tsx`, `PresentScreen.tsx`; `apps/mobile/src/lib/editor/reducer.ts`, `gestures.ts`, `save.ts`, `canvas-store.ts`.
- Routes: `apps/mobile/src/app/boards/[id]/canvas.tsx`, `present.tsx`, `index.tsx`; `apps/mobile/src/app/boards/shared/[id]`.
- Gesture rules to keep (`docs/09_CANVAS.md` section 13): 4 pt tap slop, 24 pt edge guard, 44 pt handles, one finger moves or pans, two fingers resize or zoom.
- Flags on the phone: `apps/mobile/src/lib/features.ts` (`useFeatures`) and the legacy `useAppFlags` in `apps/mobile/src/lib/boards.ts` lines 433 to 475 (TD-58, removal is G-26).
- G-13 output: the scene model and reducers in `packages/core`, the A4 board migration and whether migrated boards are already readable as canvas documents; the `/canvas/documents` routes (`docs/api/API_PLAN.md` section 5).
- Images: RN `Image` and `apps/mobile/src/components/ai/PrivateImage.tsx` (TD-54); G-08 may have adopted `expo-image`.
- `apps/mobile/package.json`: gesture-handler and `react-native-svg` versions; Reanimated absent.
- Record: what the reducer can reuse, migration state, whether `expo-image` is in, and gesture thread behaviour (`runOnJS(true)`, TD-55).

## 3. Dependencies and gates
- Stop if G-15 is not DONE.
- If G-16 is DONE, phone realtime is still out of scope here; the phone uses the G-15 save and merge path.
- Phone 3D (F-7) is unrelated; plan snapshots show as pictures.

## 4. Tasks
1. **Renderer.** Build `apps/mobile/src/components/canvas/` that draws the shared scene model with `react-native-svg` (frames clip children, z order from fractional index, rotation). Reuse the A4 editor's viewport maths where it fits; do not fork the model.
2. **Reducer.** Use the `packages/core` reducers from G-13 for ops, undo and redo. Retire phone-only reducer paths only where the shared one covers them; leave the A4 editor intact behind the flag.
3. **Gestures.** Pan, pinch zoom, select, multi-select (long press then tap), move, resize with handles, rotate handle with 15 degree snap, two-finger rotate optional. Keep the rules listed in section 2.
4. **Reanimated spike (TD-55).** Measure pan and zoom on a document with many images on the low-end Android phone with JS-thread gestures. If it misses the target in `docs/09_CANVAS.md` section 11 (30 frames per second, a target), spike Reanimated on a branch and record the result. Adding Reanimated is a native change: stop and explain before merging (section 13).
5. **Viewport image loading.** Only elements in view fetch display variants; others use thumbs. Cache keys per file and variant (adopt `expo-image` if G-08 did; otherwise record).
6. **Elements.** Frames (named, presets), text (token fonts and sizes), sticky notes, images (from device through `POST /files` with the canvas upload purpose), product cards with match labels, palettes and swatches as read-only renders, plan snapshots as images.
7. **Layers sheet.** Ordered list with rename, lock, hide, bring forward and send back.
8. **Align and distribute** from the selection bar.
9. **Comments.** Pins drawn on the canvas; a bottom sheet lists threads; read, reply, resolve; new thread by long press then "Comment".
10. **Versions.** Read-only list with "Restore" for editors (same confirm wording as web).
11. **Present mode.** Reuse `PresentScreen.tsx` patterns: frame by frame, swipe, AI marks visible.
12. **Saving and offline.** Debounced batch ops (about 1 s, as today), retry ladder from `save.ts`, local copy in the documents directory (`canvas-store.ts` pattern), conflict dialog wording from the A4 editor. Offline: edits save on the device and sync later; writes that need the server (comments, uploads) are disabled with the offline banner.
13. **Switch.** With `features.canvas_phone` on, `boards/[id]/canvas` opens the migrated canvas document; with it off, the old editor. Never write to both.
14. **Events.** Reuse the web event names for canvas edits and comments with `platform: 'ios' | 'android'`.

Files likely touched (confirm in section 2; names are proposals):
- New `apps/mobile/src/components/canvas/` (`CanvasScreen.tsx`, `SceneRenderer.tsx`, `SelectionLayer.tsx`, `LayersSheet.tsx`, `CommentsSheet.tsx`, `VersionsSheet.tsx`).
- `apps/mobile/src/lib/canvas/` (`api.ts` for `/canvas/documents`, `store.ts` for the device copy, `save.ts` reusing the A4 retry ladder).
- `apps/mobile/src/app/boards/[id]/canvas.tsx` and `present.tsx` (switch on `features.canvas_phone`).
- `apps/mobile/src/lib/features.ts` (flag id), copy file for new strings.
- Tests beside each new file.

## 5. Front end
- Screens: canvas list inside a project and in Boards; canvas editor full-screen modal; layers sheet; comments sheet; present.
- Toolbars: top (back, title, undo, redo, more), bottom (select, frame, text, note, image, product); selection bar (duplicate, delete, arrange, align, lock).
- States: loading skeleton, empty canvas hint, offline banner, "This design changed on another device" dialog, not-found, no access.
- Accessibility: every element announces kind, name and label ("Image, Made with AI, in frame Client view"); touch targets at least 44 pt; reduced motion disables animated zoom.
- Primitives and icons from G-01 and G-02 phone sets only.

## 6. Back end and database
- No new tables. Uses G-13 and G-15 routes (`/canvas/documents/*`, threads, versions).
- If a phone-only need appears (for example a smaller element page size), add a query parameter to the existing contract, bump contracts, and record it.
- Deletion coverage unchanged; the device copy is deleted on sign-out and account deletion (check `canvas-store.ts` behaviour and extend it to the new store).

## 7. AI or provider
None. AI images keep their "Made with AI" mark; no AI calls start from this prompt.

## 8. Security and privacy
- Bearer token from SecureStore as today; no new storage of secrets.
- The on-device canvas copy holds element JSON and file ids, never signed URLs past their lifetime.
- Viewers and commenters get no edit controls and the API refuses their edits (G-15 matrix).

## 9. Errors and edge cases
Image upload fails (element keeps a placeholder with retry); file processed but moderation holds it (placeholder says "Waiting for a check"); conflicting save (dialog); document deleted elsewhere (close with message); very large document (load first page of elements, then the rest by viewport); low memory warning (drop off-screen display images); app killed mid-save (local copy restored on next open).

## 10. Tests
- Mobile unit tests (jest-expo, Testing Library): renderer z order and clipping, gestures with the slop and edge rules, reducer integration, save machine with retries, offline gating, switch between old and new editors. Command: `pnpm --filter @tatva/mobile test -- canvas`.
- Core tests stay green: `pnpm --filter @tatva/core test`.
- No simulator runs (house rule). Maestro flows may be written and syntax-checked only (D-P9-30).

## 11. Acceptance
Done when:
1. Mobile unit tests above pass.
2. A migrated A4 board opens as a canvas with the same items in the same places (fixture comparison test).
3. The founder's phone walk passes on the iPhone (TestFlight) and the low-end Android phone, after the founder asks for a build:
   1. Sign in with a test number. Open Boards, open an older A4 board: it shows as a canvas with one A4 frame.
   2. Pinch to zoom out and in; pan with one finger on empty space.
   3. Add a note, type a line, move it, resize it, rotate it.
   4. Add a photo from the camera roll; wait for it to appear.
   5. Select two items, align left, then undo and redo.
   6. Open the layers sheet, lock one item, try to move it (it stays).
   7. Open comments, reply to a thread left on the web, resolve it.
   8. Turn on airplane mode, move an item, turn it off: the change syncs and the web shows it after refresh.
   9. Open Present, swipe through frames; AI images show "Made with AI".
   10. On Android, repeat steps 2 and 3 in low-power mode and note any stutter.
4. Pan and zoom figures on the low-end Android phone are recorded (measured, not assumed).
5. Phone screenshots from both devices attached to the record.

## 12. Out of scope
Realtime on the phone; rulers and custom guides; shapes beyond rectangle; copy between documents; video playback on the canvas; phone 3D (F-7).

## 13. Stop-and-explain points
- Adding Reanimated or any other native module: write the measured reason and the build impact (new binary, no over-the-air update) before merging, and wait for the founder.
- If the A4 migration from G-13 lost data in any fixture, stop and record before switching any board.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`, with the walk steps under "What you need to do". Update the G-17 row in `docs/implementation-prompts/00_RUN_ORDER.md` and TD-55 state. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes. No EAS build or update unless the founder asks.
