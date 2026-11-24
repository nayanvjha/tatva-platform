# G-13: Creative Canvas engine (web)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-13-canvas-engine` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-13` |
| Depends on | G-10 (spine: `project_assets`, `projectAccess`), G-01 (kit, `ShortcutSheet` pattern) |
| Gate | D-G-05 (engine and storage). Default: own scene model in `packages/core`, rendered with Konva (MIT) on web; new `canvas_documents` and `canvas_elements`; existing A4 boards migrate in as fixed-size frames. **Stop-and-explain point**: inspect, write the options note in the record, then the migration; stop for the founder if the evidence contradicts the default. Realtime is not here (D-G-06, G-16) |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: one migration for the `file_purpose` value `canvas_asset` (own file, before use), one migration for the tables, one seed (flag, limits), one contracts minor bump |
| Flags | `features.canvas_web` (new, seeded off; registry id `canvas_web`, distinct from the existing `design_canvas` and `canvas_prefs` ids; check what `design_canvas` covers and record) |
| Docs to read | `docs/09_CANVAS.md` (all), `docs/database/DATA_MODEL.md` sections 1, 5, 11, 12, `docs/api/API_PLAN.md` sections 1, 5, `docs/04_DESIGN_SYSTEM.md` sections 11.1, 12, 13, `docs/03_PRODUCT_ARCHITECTURE.md` section 5, `docs/13_BACKEND.md` sections 2, 6, `docs/testing/TEST_STRATEGY.md` row G-13 |

## 1. Objective
Ship the infinite Creative Canvas on the web: a framework-free scene model in `packages/core` (ops, fractional z, groups and frames, geometry, undo), a Konva renderer in `apps/web`, server persistence where every element is a row and writes are batched ops with version checks, the full G-13 interaction list in `09_CANVAS.md` section 3 with the keyboard shortcuts and context menus below, and a non-destructive migration of A4 boards into documents with one A4 frame each.

## 2. Inspect first
- Existing board geometry: `packages/core/src/canvas.ts` (`Box`, `CropInsets`, `ItemPlacement`, `LabelPlacement`, `CanvasDoc`, `PAGE`, `DUPLICATE_OFFSET`, `MIN_SIDE`), `boards.ts`, their tests; `clampZoom`, `fitScale`, `snapMove`, `equalSpacing` wherever they live.
- Phone A4 editor: `apps/mobile/src/lib/editor/reducer.ts`, `save.ts` (1 s debounce; retries 2 s, 5 s, 15 s), `canvas-store.ts`, `gestures.ts`, `canvas-api.ts`; `apps/mobile/src/components/editor/` (`BoardCanvas.tsx`, `PresentScreen.tsx`).
- Server: `packages/db/migrations/0024_board_canvas.sql` (`board_canvases.placements jsonb`, `board_exports`), `0015_boards.sql`, `apps/api/src/modules/boards/`, `apps/api/src/modules/canvas/` (only `canvas/feed`, unrelated, stays), `packages/contracts/src/files.ts` (`board_photo` refused).
- Plan Studio patterns to reuse, not to merge: `apps/web/src/components/plan-studio/ShortcutSheet.tsx`, `a11y/` (`keyboard.test.tsx`, `outline.ts`, `announce.ts`), `PlanOutline.tsx`; `Canvas2D.tsx` stays separate.
- `apps/web/package.json` (no Konva today); `apps/web/e2e/plan-perf.spec.ts` for the perf spec pattern.
- Record in the options note: (a) Konva versus alternatives with licence evidence (tldraw licence and watermark, Excalidraw style), (b) whether DATA_MODEL `z numeric` or 09's fractional index string is used, (c) element type list (DATA_MODEL: `image`, `text`, `shape`, `line`, `frame`, `group`, `sticky`, `swatch`, `product`, `plan_snapshot`, `video`), (d) how board placements map to elements, (e) whether `canvas_versions` is created here or in G-15.

## 3. Dependencies and gates
- G-10 and G-01 DONE. If G-10 stopped, skip this prompt and list it.
- **Stop-and-explain (D-G-05).** Options note first (at least: A Konva plus own model per default; B tldraw with a commercial licence; C Excalidraw; D extend `board_canvases`). Proceed with A if supported. **Stop and ask the founder** if the evidence contradicts it (for example Konva cannot meet the 2,000-element target in a spike, or a licence changed).
- Comments, exports and named versions UI are G-15; interior tools and imports beyond upload and project assets are G-14; phone renderer is G-17.

## 4. Tasks
1. Options note and a short Konva spike (2,000 mixed elements, pan and zoom, recorded frame rate; targets from 09 section 11, labelled targets).
2. Migration A (own file): `ALTER TYPE file_purpose ADD VALUE 'canvas_asset'`. Migration B: `canvas_documents`, `canvas_elements` (and `canvas_versions` if the note puts it here) per DATA_MODEL section 5; FK from `project_assets.canvas_document_id` added now; `canvas_elements.file_id` RESTRICT and registered in `ai_file_is_owned_by_project()`; indexes and grants; 0065-style header.
3. Scene model in `packages/core/src/scene/`: element types, `applyOps(scene, ops)` (create, update fields, delete, reorder), fractional z helpers, group and frame transforms (nested), hit testing, bounds, snapping (guides on edges and centres, grid, spacing hints), align and distribute, undo and redo stack per user (cap 200 steps, target), clipboard JSON shape. Pure functions with unit tests; no DOM.
4. Konva renderer `apps/web/src/components/canvas/`: stage, layers, viewport-culled images (only visible images request display variants; others thumbs), selection box with resize and rotate handles, marquee, guides overlay, frames that clip children, text editing overlay, sticky notes auto-height, shapes (rectangle, ellipse, line, arrow) with token colours and stroke widths.
5. Persistence: `POST /canvas/documents/:id/ops` with `{base_version, ops}` about 1 s after the last change; server applies in one transaction, bumps `version`, merges field by field when ops touch different elements or fields, returns 409 `CANVAS_VERSION_CONFLICT` with current rows only for the same field of the same element; client conflict dialog with 002 spec 7.4 words; retries 2 s, 5 s, 15 s then a banner; IndexedDB local copy.
6. Routes per `API_PLAN.md` section 5 for this prompt: `GET, POST /canvas/documents`, `GET, PATCH, DELETE /canvas/documents/:id`, `POST /canvas/documents/:id/ops`, `POST /canvas/documents/:id/import` (upload file and project asset sources only here). `MEMBER +web` with `projectAccess` (`view` to read, `edit` to write); rate-limit ids `canvas.doc.create`, `canvas.ops`; op batch size limit and props size limit (16 KB, DATA_MODEL) from settings.
7. Uploads: drop, paste or pick images through `POST /files` purpose `canvas_asset`, J-12 processing; placeholder element until processed; system clipboard image paste uploads.
8. A4 board migration: an idempotent job or script creates one `canvas_documents` row (`kind 'board_a4'`, `source_board_id`) with one A4 frame per board that has a `board_canvases` document; `ItemPlacement` becomes `image` or `product`, `LabelPlacement` becomes `text` with the same font and token colour. Old boards stay readable and editable on the phone until G-17. Run locally; on staging only when the founder asks.
9. Every interaction in the table below, each with its menu equivalent; shortcut sheet opens with `?`; shortcuts suspended while a text field has focus; browser zoom keys not captured outside the canvas.
10. Context menus per 09 section 5 (empty canvas, image, text, note, shape, frame, multiple); items whose feature is not built (Edit in Studio, Animate, Find similar products, Export frame, comments) are absent until their prompt ships.
11. Outline view (frames and elements in order with names) for keyboard and screen-reader users; announcements of kind, name, position and AI label.
12. Perf spec `apps/web/e2e/canvas-perf.spec.ts` (pan, zoom, drag on a large document); results recorded against 09 section 11 targets; misses recorded, not hidden.

| Action | Keys (Cmd on macOS, Ctrl elsewhere) | Non-keyboard equivalent |
|---|---|---|
| Select tool | V | Tool rail |
| Hand (pan) | H, or hold Space; middle mouse drag; two-finger scroll | Tool rail |
| Frame | F | Tool rail |
| Text | T | Tool rail |
| Sticky note | N | Tool rail |
| Rectangle, ellipse, line, arrow | R, O, L, Shift+L | Shapes menu |
| Comment (G-15) | C | absent until G-15 |
| Undo, redo | Cmd+Z, Cmd+Shift+Z | Top bar |
| Copy, paste, cut | Cmd+C, Cmd+V, Cmd+X | Context menu |
| Duplicate | Cmd+D; Alt+drag | Context menu |
| Delete | Delete or Backspace | Context menu |
| Group, ungroup | Cmd+G, Cmd+Shift+G | Context menu |
| Bring forward, send backward | Cmd+], Cmd+[ | Arrange menu |
| To front, to back | Cmd+Shift+], Cmd+Shift+[ | Arrange menu |
| Lock, unlock | Cmd+Shift+K | Context menu, layers panel |
| Zoom in, out | Cmd+=, Cmd+minus; Cmd or Ctrl+wheel; pinch | Zoom menu |
| Zoom to fit, to selection, to 100 % | Shift+1, Shift+2, Shift+0 | Zoom menu |
| Select all | Cmd+A | Edit menu |
| Add to selection | Shift+click | Marquee |
| Nudge | Arrows (1 unit), Shift+arrows (10) | Inspector x, y fields |
| Move on one axis | Shift while dragging | Inspector x, y fields |
| Resize keeping proportions | Shift while dragging a handle (images keep by default) | Inspector w, h with lock |
| Rotate, snap to 15 degrees | Drag rotate handle, Shift to snap | Inspector rotation field |
| Toggle grid, toggle snap | Cmd+', Cmd+Shift+' | View menu |
| Rename layer | Enter on a layer row | Layers panel |
| Hide, show | Cmd+Shift+H | Layers panel |
| Shortcut sheet | ? | Help menu |
| Escape | Clear selection, leave text edit, cancel tool | n/a |

Zoom range 5 % to 800 % (target). Every drag has a non-drag alternative (WCAG 2.5.7).

## 5. Front end
- Web route `/canvas` list and `/canvas/[id]` editor (full-screen tool: slim top bar with back to project, project name, document title, undo, redo, zoom, share placeholder absent until G-15). Panels: tool rail 48 with 32 px `IconButton`s and `Tooltip`s, layers panel 280, inspector 320, floating toolbars level 2 radius 8 (04 section 11.1). G-02 icons (`frame`, `connector`, `group`, `lock-layer`, `select`, `hand`, `sticky`, `shape`, `text`, `crop`, `layers`).
- Below 1024 px: panels become `Sheet`s; below 768 px the web canvas is view and light edit only (record the subset).
- No placeholder buttons. The G-04 `/canvas` product page appears only when the flag is on.

## 6. Back end and database
- New `canvas` documents module code beside the existing `canvas/feed` (keep that route unchanged); all new routes in `route-coverage.test.ts`, `rate-limit-coverage.test.ts`, OpenAPI.
- **Deletion coverage**: documents cascade with the owner's projects; documents without a project are deleted by J-10 directly; `canvas_elements.file_id` RESTRICT released before J-15; update `apps/worker/src/jobs/deletion.ts`, `apps/worker/test/deletion.test.ts`, `apps/api/test/deletion.e2e.test.ts` in this prompt.
- Audit rows: one per op batch for deletions by an editor who is not the owner (13_BACKEND section 8), not one per op.

## 7. AI
None. AI images placed on the canvas keep "Made with AI" as a non-removable badge on the element.

## 8. Security and privacy
- Every read and write through `projectAccess`; viewers cannot send ops (403 never, 404 for strangers, 409 or a refusal code for viewers as G-10 sets).
- Props validated by zod per element type; text rendered as text, never HTML.
- Signed image URLs per variant with the standard TTL; no bytes inlined.

## 9. Errors and edge cases
- Stale `base_version` on different fields: merged silently; same field: conflict dialog.
- Offline: ops queue in IndexedDB and replay in order; a banner says "Saved on this device".
- Upload rejected by J-12: placeholder becomes an error tile with the reason; removable.
- Element limit reached: refusal with the limit in words; nothing lost locally.
- Group containing a locked element: moves as a group; the locked child cannot be selected alone.
- Board migration on a board with an unknown placement kind: skipped and listed, board untouched.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/core test`: scene ops, fractional z ordering, nested group transforms, snapping, align and distribute, undo cap, clipboard round trip, board-to-scene mapping.
- `pnpm --filter @tatva/api test`: `canvas-documents.e2e.test.ts` (CRUD, op batches, field merge, 409 on true conflict, size limits, access matrix, feature off), route and rate-limit coverage, deletion.
- `pnpm --filter @tatva/worker test`: board migration idempotent; J-10 and J-15 coverage.
- `pnpm --filter @tatva/web test`: keyboard map (every row of the table), context menu items by target, outline announcements.
- `pnpm --filter @tatva/web e2e`: interaction list from 09 section 3 on the stub; `canvas-perf.spec.ts`; axe on the editor chrome.

## 11. Acceptance
Done when:
1. The options note and spike results are in the record before the migration commit.
2. Every G-13 capability in 09 section 3 works on web with the shortcut table and menus above (Playwright evidence).
3. Every element persists on the server; reload and a second browser show the same document; a true conflict shows the dialog.
4. A4 boards appear as documents with one A4 frame each locally, and the phone editor still opens the old board.
5. Perf results recorded against the 09 section 11 targets.
6. Screenshots of the canvas list and editor (empty, with frames and images, selection with handles, shortcut sheet) at 375, 768 and 1280 widths.

## 12. Out of scope
Comments, exports, named versions UI, share roles (G-15); interior tools and imports from Collections, Studio, catalogue and plans (G-14); realtime (G-16); phone renderer (G-17); plans editing (stays in Plan Studio).

## 13. Stop-and-explain points
- D-G-05, as section 3. Stop for the founder if the evidence contradicts the default.
- Any change to `board_canvases` or `boards` columns: stop; migration must only read them.
- A new always-on service for canvas work: not allowed here (D-G-06).

## 14. Reporting
1. Technical report: options note, spike numbers, migrations, seed and contracts numbers, packages and files, routes, board migration counts, tests and results, perf, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-13 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes, and it would apply both migrations on staging. Do not run the board migration on staging unless the founder asks.
