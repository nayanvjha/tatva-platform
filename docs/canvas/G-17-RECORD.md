# G-17 record: the Canvas on the phone

Branch `claude/track-g-17-phone`, cut from GitHub `main` `4d101a8d` on 26 Nov 2026, in the single Track G session. Seed 081 (`features.canvas_phone` off), contracts 0.151.0, no migration. The earlier WIP commit `d55daa7d` (seed 079, contracts 0.150.0) was renumbered because RR-5 and AIA took those numbers on GitHub `main`.

## 1. Inspect-first answers

- **Scene model.** The phone uses the shared `@tatva/core` `scene` module (the reducers from G-13, `drawOrder`, `zFor` and `boardToElements`). There is no phone copy of the model.
- **Routes.** Only the G-13 and G-15 routes (`/canvas/documents/*`, threads, versions, restore, the canvas file route, `/import`). No contract change beyond the flag id.
- **expo-image.** G-08 did not adopt it, so `CanvasImage` uses React Native `Image` with the bearer header. Recorded as a gap.

## 2. How it is built

- **Renderer (`SceneView.tsx`).** The scene is drawn with plain views, not `react-native-svg` as the prompt proposed.
  - Reason: private pictures need the bearer header, and only `Image` sends it.
  - `react-native-svg` (already in the app) draws only lines, arrows and triangles. The file is on the `RAW_SVG_EXEMPT` list as a user drawing, not an icon.
  - Siblings are drawn by fractional z. Frames clip their children; rotation turns an element about its own box.
  - Every element has an accessibility label made of its kind, name and AI mark, for example "Image, Made with AI, in frame Room".
- **Document machine (`lib/canvas/doc.ts`).**
  - The shared reducers apply ops, undo and redo.
  - Saves are debounced by about 1 s and follow the A4 retry ladder: 2 s, 5 s, then 15 s, after which the canvas is "Saved on this phone".
  - A 409 conflict opens the A4 dialog wording: "Keep mine" resends on the server's version; "Use theirs" reloads.
  - `alignOps` and `distributeOps` leave locked items in place.
- **Copy on the phone (`store.ts`).** The scene, the version and the unsent ops are kept, so an app killed in the middle of a save comes back with its changes. No signed URLs are kept.
- **Viewport (`viewport.ts`).**
  - Zoom runs from 5 to 800 per cent about the pinch point.
  - Other helpers: fit, the visible area and hit testing (top-most first; a child of a group selects the group).
  - Rotation snaps to 15 degrees.
  - The gesture constants come from the A4 editor: tap slop 4, edge guard 24, handle target 44.
- **Screen (`CanvasScreen.tsx`).**
  - Gestures: pan, pinch, tap select, long press then tap to multi-select, move, resize handles and the rotate handle.
  - Bars: a top bar (back, undo, redo, more), a bottom bar (frame, text, note, photo) and a selection bar (duplicate, delete, arrange, align, lock).
  - Present runs frame by frame with swipe.
  - The offline banner turns off comments and photos. A photo goes through `POST /files` with `canvas_asset` and is then placed with `/import`.
- **Sheets (`CanvasSheets.tsx`).**
  - Layers: select, lock, bring forward and send back.
  - Comments: threads, reply, resolve and reopen, and a new comment at the centre of the view.
  - Versions: a read-only list; editors restore with the web confirm wording.
- **Switch (`BoardCanvasSwitch.tsx`).** With `canvas_phone` on and a canvas already made from the board, `boards/[id]/canvas` opens the canvas. Otherwise it opens the A4 editor exactly as before. The two editors never write the same board.
- **Picture loading.** Elements in view load the `display` variant; others load `thumb`.

## 3. Tests

`src/lib/g17-canvas-phone.test.tsx` has 9 tests, all passing:
- The save machine, retries, conflict, and undo and redo.
- Unsaved changes laid back on top of the server copy.
- Align and distribute.
- Viewport maths and the gesture constants.
- Hit testing.
- Renderer z order, frame clipping and the AI mark label.
- **The A4 fixture comparison:** a landscape board with two pictures and a label becomes one A4 frame, with every item in the same place and size and nothing skipped.
- The switch, with the flag off and on.

Mobile type check, lint and the core tests also ran (see the technical report).

## 4. Not done (gaps)

- **Founder phone walk** (section 11 step 3) and the **pan and zoom figures on the low-end Android phone** (step 4). Both need a build, which waits for the founder to ask.
- **TD-55 (Reanimated).** Not measured, so not spiked. Gestures run on the JS thread through react-native-gesture-handler. No native module was added.
- **Layers:** the phone now leaves out layers hidden on the web (not drawn, not hit; gaps pass, test in `g17-canvas-phone.test.tsx`). The phone itself still has no rename or hide control. **Comments:** pins are not drawn on the canvas, and a new comment goes at the view centre, not at a long-press spot.
- **Events:** only `canvas_comment_added`. Edit events with `platform` are not sent yet.
- **Edge cases:** no "Waiting for a check" placeholder for held uploads. Large documents are not paged. There is no handling for a low memory warning.
- **Other:** no expo-image cache; no canvas list inside a project; no reduced-motion check for animated zoom (zoom is not animated today).
