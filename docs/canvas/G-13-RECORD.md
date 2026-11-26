# G-13 record: Creative Canvas engine (web)

Date: 25 Nov 2026. Branch `claude/track-g-13-canvas-engine`, cut from `main` `3199f219`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-13-CANVAS-ENGINE.md`.

## 1. Options note (D-G-05 stop-and-explain), written before the migrations

### Evidence

- Boards today: `board_canvases` (0024) holds one A4 page per board as a `placements` JSON array (`ItemPlacement`: an image from a board item with crop and caption; `LabelPlacement`: text with font, size, colour, alignment) with a whole-document `version`. The phone A4 editor (`apps/mobile/src/lib/editor/`) saves the whole array after a 1 s debounce. There is no element table and no infinite canvas.
- `packages/core/src/canvas.ts` holds page geometry (`PAGE` 842 x 595, `MIN_SIDE`, `DUPLICATE_OFFSET`, zoom 25 to 400 per cent): useful for the A4 frame size and the mapping.
- `design_canvas` in the flag registry is the phone room designer (`features.design_studio`), unrelated; `canvas_prefs` is the board preferences setting. The new flag is `canvas_web`.
- `apps/web/package.json` had no canvas library. Konva 10.9.1 (published 31 Oct 2026) is MIT (npm registry metadata, read 25 Nov 2026). `react-konva` 19.3.2 needs React 19.3 while the app is on 19.2.3, so Konva is driven directly (imperative stage inside a React component), with no `react-konva`.
- tldraw: its SDK licence requires a paid business licence for production and shows a "made with tldraw" watermark otherwise (tldraw licence page, as known on the read date; not re-read in this session, so treated as a reason to prefer A, not as evidence for a new decision). Excalidraw (MIT) has a hand-drawn style and its own scene format, which do not fit Tatva's design tokens or element rows.

### Options

| Option | For | Against |
|---|---|---|
| A. Own scene model in `packages/core`, Konva renderer, `canvas_documents` and `canvas_elements` (the default) | Framework-free model shared with the phone (G-17); element rows match DATA_MODEL; MIT | We write snapping, groups and undo ourselves |
| B. tldraw with a commercial licence | Mature editor | Licence cost and watermark; its own store does not map to element rows |
| C. Excalidraw | MIT | Hand-drawn look; scene JSON blob, not rows |
| D. Extend `board_canvases` | No new tables | One JSON blob per page; no infinite canvas; whole-document saves; would change a table the phone uses |

### Answers

(a) **Konva** (A). (b) **`z numeric`** as DATA_MODEL says: a new element takes the midpoint between its neighbours; when the gap falls under 1e-9 the document's z values are renumbered in one op batch. (c) The **DATA_MODEL element list**: image, text, shape, line, frame, group, sticky, swatch, product, plan_snapshot, video (G-13 draws image, text, shape, line, frame, group, sticky; the others are G-14 and G-18). (d) **Board mapping**: each board with a `board_canvases` row becomes one `board_a4` document with one frame of the page size; `ItemPlacement` becomes an `image` (or `product` when the board item is a catalogue product) inside the frame with its crop in props; `LabelPlacement` becomes a `text` with the same font, size, colour token and alignment. The board rows are only read. (e) **`canvas_versions` waits for G-15** (named versions UI), so it is not created here.

### Choice

**Option A** (the D-G-05 default, DECIDED in master plan 8.1). No column of `boards` or `board_canvases` changes; the migration only reads them. No new always-on service. No stop for the founder.

## 2. Spike and performance (09 section 11 targets)

The spike is the shipped renderer: `apps/web/e2e/canvas-perf.spec.ts` is folded into `apps/web/e2e/canvas.spec.ts` (test "performance"). On a 2,000-element document (stickies, text, rectangles, ellipses) in headless Chromium on the build laptop: **panning 60 frames per second, zooming 53 frames per second** (frames counted with `requestAnimationFrame` during 40 wheel pans and 20 Mod+wheel zooms). These are this machine's numbers, not the low-end Android phone's; the phone renderer is G-17. The editor rebuilds its nodes on every model change (not on pan or zoom); a 2,000-element drag was not measured and is the first thing to profile if a document feels slow.

## 3. Built

- **Numbers**: migrations **0076** (`file_purpose` `canvas_asset`) and **0077** (`canvas_documents`, `canvas_elements`, the `project_assets.canvas_document_id` foreign key, the file guard), seed **075** (`features.canvas_web` off, `canvas.limits` 2,000 elements, 200 ops per batch, 16 KB props; targets), contracts **0.146.0**. Konva **10.9.1** added to `apps/web` (MIT).
- **Deviation from DATA_MODEL, recorded**: `canvas_elements.field_versions jsonb` (the document version each field was last written at). Without it the server cannot tell which fields changed after a client's `base_version`, so it could not merge field by field.
- **Scene model** `packages/core/src/scene/` (exported as `scene`): element types, `applyOps` (create, update fields, delete with children, reorder; refuses missing, duplicate, non-container parents and cycles), fractional `z` (midpoint, ends step by 1, renumber), absolute boxes through nested groups and frames, hit testing (a group selects as one), draw order, viewport culling, snapping (edges, centres, grid; guides), align and distribute, undo history (200 steps) with inverse ops, clipboard JSON (`tatva-canvas` v1) and paste with new ids, the server's field-conflict rule, and the A4 board mapping.
- **API** `apps/api/src/modules/canvas-documents/` beside the unchanged `GET /canvas/feed`: `GET, POST /canvas/documents`, `GET, PATCH, DELETE /canvas/documents/{id}`, `POST /canvas/documents/{id}/ops`, `POST /canvas/documents/{id}/import` (upload file or project asset). Member policy plus `projectAccess` (view, edit, owner); a document without a project is its owner's alone; 404 for anyone else. Props are checked per type by zod and by size; parents must be a group or frame in the same document; files must be the caller's own or a file of an asset in the document's project. A batch runs in one transaction under a lock on the document, bumps `version`, merges a stale batch field by field and answers 409 `CANVAS_VERSION_CONFLICT` with the current rows only for the same field of the same element. Limits answer 422 `CANVAS_LIMIT_REACHED`. An editor's deletions write one audit row per batch. A new document in a project becomes a `canvas_document` project asset. Buckets `canvas.doc.read`, `canvas.doc.create`, `canvas.doc.write`, `canvas.ops`, `canvas.import` (targets).
- **Uploads**: `POST /files` purpose `canvas_asset` while `canvas_web` is on; J-12 processes it like other member pictures (moderation left pending); drop or paste on the stage uploads and places it.
- **Worker**: J-56 `canvas-board-migration` (hourly, only while `canvas_web` is on): one `board_a4` document per board with a `board_canvases` row, one A4 frame (842 by 595 or 595 by 842), items as images (or products), labels as text; boards only read; idempotent; missing items skipped and listed. J-10: the person's own canvases go; elements they made in other people's canvases pass to that canvas's owner. J-15: removed elements release their picture.
- **Web** `/canvas` (list, New canvas) and `/canvas/{id}` (full-screen editor): Konva stage driven directly; tool rail with tooltips (Select, Hand, Frame, Text, Sticky, Rectangle, Ellipse, Line, Arrow); move, resize and rotate with the transformer (rotation snaps every 15 degrees; images keep proportions); snapping guides while dragging; pan by Hand, Space, or wheel; zoom by Mod+wheel, buttons and keys (5 to 800 per cent); text and sticky editing; context menu by target; outline for keyboard and screen-reader users with announcements (kind, position, Made with AI); shortcut sheet on `?`; undo and redo; save about 1 s after a change with retries 2 s, 5 s, 15 s then "Saved on this device" and Retry; the conflict dialog (Keep mine, Keep theirs). Images load the display picture only when on screen (thumbnail otherwise) and keep a "Made with AI" badge. Below 1024 px the outline folds away; below 768 px the canvas is view and light edit (fewer top-bar buttons).

## 4. Tests and results

- `@tatva/core` scene: 11 passed (289 in core).
- `@tatva/api` `canvas-documents.e2e.test.ts`: 9 passed (switch, CRUD with idempotent create as a project asset, roles, op batches, merge on different fields, 409 on the same field, props, parents and frame cascade, limits, imports and the file guard, the editor's audit row, an own canvas without a project). Route and rate-limit coverage pass.
- `@tatva/worker`: `canvas-board-migration.test.ts` 2 passed; the deletion diff seeds both new person columns (only the known `spatial_captures` failure remains).
- `@tatva/db` `canvas-schema.test.ts` and migrator (settings 138): pass except the known "TB-2 seed 020".
- `@tatva/contracts`: 524 passed (OpenAPI paths include the seven routes).
- `@tatva/web`: `canvas.test.ts` 42 passed (every keyboard row, typing suspension, Ctrl on other systems, sheet rows, zoom limits, document state: save, retries, conflict choices, undo and redo, context menu items by target with no unbuilt items). Typecheck, lint and token lint clean for the new files.
- `@tatva/web` e2e (`CANVAS_E2E=on`, stub `STUB_CANVAS`): list, new canvas, Frame by key, Rectangle by key, Sticky from the rail with text, outline, saved, undo, shortcut sheet, context menu without unbuilt items; performance as section 2. Screenshots in `docs/canvas/G-13-shots/` (list, empty, selection, shortcuts at 1280, 768, 375 px).
- Not run: the full `pnpm check` (one at a time). The board migration was run only in the test database, not on local data or staging.

## 5. Not built yet, and why

- Gap close (26 Nov 2026), built behind `canvas_web`, unit tested; browser tests updated, not run:
  - Built: Layers panel (top to bottom, select on click, move up and down as reorder ops). `layout-tools.test.ts`.
  - Built: inspector (x, y, width, height, rotation; one op on blur or Enter). `layout-tools.test.ts`.
  - Built: align (left, centre, right, top, middle, bottom) and distribute across and down. `layout-tools.test.ts`.
  - Built: Grid and Snap buttons, a drawn grid, marquee by dragging on empty canvas, Alt+drag duplicate, Shift+drag one axis. `layout-tools.test.ts`.
  - Built: unsaved ops kept in IndexedDB per canvas, with "Restore unsaved changes" or "Discard" on load. `pending-store.test.ts`.
  - Built: the shortcut sheet lists the new drags. `canvas.test.ts`.
  - Built (26 Nov 2026, second pass): Hide and show now saves for everyone. `hidden` is an element field (migration `0086_canvas_hidden.sql`, `canvas_elements.hidden boolean NOT NULL DEFAULT false`), optional in the contracts (`CanvasElement`, create and update ops; the API sends it only when true). Hide and Show are one update op through the usual save path, so they undo, merge field by field, travel through live editing (Yjs field) and restore with a saved version. Hidden layers and everything inside a hidden group or frame are not drawn, not hit, and left out of selection, select all, marquee and snapping; exports (worker `AND NOT hidden`, plus the core SVG renderer) and the shared viewer (`/shared/canvas/:token`) leave them out. Only editors see the Hide and Show button. The device-only `localStorage` mark is gone (old marks are not carried over). Tests: `layout-tools.test.ts`, `scene.test.ts`, `ydoc.test.ts`, `canvas-documents.e2e.test.ts`, `canvas-collab.e2e.test.ts`, `canvas-export.test.ts`, `canvas-hidden.test.ts`. Not done: the phone editor (`apps/mobile`) still draws hidden layers.
  - Not checked: the Konva draw path is not covered by a unit test (no canvas in jsdom); the browser specs `canvas.spec.ts`, `canvas-interior.spec.ts` and `canvas-realtime.spec.ts` were updated for the Layers panel but not run.
- Konva's built-in text editing is not used; a plain text box over the stage edits text and stickies.
- The canvas product page (G-04 `/canvas` marketing page) is unchanged; `/canvas` is now the member list when the flag is on.
