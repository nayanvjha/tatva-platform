# 09 Creative Canvas

Written 24 Nov 2026 for Track G. Planning only: no code changed. Built by G-13 (engine, web), G-14 (interior tools and asset import), G-15 (export, comments, versions, permissions), G-16 (realtime, gated on D-G-06), G-17 (phone). Figures in section 11 are **targets**, not measurements.

## 1. Purpose and boundaries

The Canvas is an infinite, zoomable board for composing interior ideas: images, products, palettes, notes, frames for client presentation, and comments. It is not the floor-plan editor. Plans keep `PlanScene` and the Plan Studio `Canvas2D.tsx` (bounded, millimetres, engine-validated). A plan appears on the Canvas only as a linked snapshot element.

## 2. Engine and storage decision (D-G-05)

**Default (stop-and-explain point in G-13):** own scene model in `packages/core` (framework-free, like the existing board geometry helpers `clampZoom`, `fitScale`, `snapMove`, `equalSpacing`), rendered with Konva (MIT) on web; new tables `canvas_documents` and `canvas_elements`; existing A4 boards migrate in as fixed-size frames.

Why: tldraw needs a commercial licence and shows a watermark without it; Excalidraw's hand-drawn look conflicts with the editorial direction; Konva is low level and proven with large images. The scene model in `packages/core` lets the phone (`react-native-svg` plus gesture handler today) share types, reducers and geometry with the web.

## 3. Capability list

Status words: **New** (build), **Exists (phone)** (in the A4 editor `apps/mobile/src/components/editor/` and `src/lib/editor/reducer.ts`), with the prompt that delivers it on web.

| Capability | Behaviour | Status | Prompt |
|---|---|---|---|
| Infinite canvas | Unbounded plane; coordinates in canvas units (float); origin at document centre | New | G-13 |
| Pan | Space plus drag, middle mouse drag, two-finger scroll on trackpad; one finger on empty area on touch | Exists (phone, bounded) | G-13 |
| Zoom | Ctrl or Cmd plus wheel, pinch, keyboard; range 5 % to 800 % (target); zoom to selection, zoom to fit | Exists (phone, `clampZoom`) | G-13 |
| Select | Click; shift-click adds; drag on empty area draws a marquee | Exists (phone multi-select) | G-13 |
| Multi-select | Marquee or shift; bounding box with handles | Exists (phone) | G-13 |
| Drag | Move selection; shift locks axis; arrow keys nudge 1 unit, shift plus arrow 10 | Exists (phone move) | G-13 |
| Resize | Corner and edge handles; shift keeps proportions (images keep by default, `keep_proportions` exists) | Exists (phone `setBox`) | G-13 |
| Rotate | Handle above the box; shift snaps to 15 degrees | New | G-13 |
| Duplicate | Ctrl or Cmd plus D; Alt plus drag | Exists (phone) | G-13 |
| Delete | Delete or Backspace; undoable | Exists (phone `remove`) | G-13 |
| Group and ungroup | Ctrl or Cmd plus G, plus Shift to ungroup; groups nest | New | G-13 |
| Layers | Ordered list per frame and document; bring forward, send backward, to front, to back; lock; hide; rename | Partial (phone `arrange`) | G-13 |
| Guides | Smart guides on edges and centres of nearby elements; user ruler guides | New | G-13 |
| Snap | To guides, grid (toggle), other elements; spacing hints | Exists (phone `snapMove`, `equalSpacing`) | G-13 |
| Align and distribute | Left, centre, right, top, middle, bottom; distribute horizontally and vertically | Exists (phone `align`, `distribute`) | G-13 |
| Undo and redo | Unlimited within the session (target cap 200 steps), per user | Exists (phone reducer) | G-13 |
| Copy and paste | Within and across documents (clipboard holds element JSON plus asset ids); paste image from system clipboard uploads it | New | G-13 |
| Keyboard shortcuts | Section 4 | New | G-13 |
| Context menus | Section 5 | New | G-13 |
| Comments | Pinned to a point or an element; threads; resolve; mentions | New | G-15 |
| Text | Fonts from tokens (Spectral, IBM Plex Sans); sizes from the type scale; colours from tokens | Exists (phone label: 80 chars, fixed sizes) | G-13 |
| Sticky notes | Coloured note with text, auto-height | New (phone has `note` items) | G-13 |
| Shapes | Rectangle, ellipse, line, arrow, with token colours and stroke widths | New | G-13 |
| Frames | Named artboards with fixed size presets (A4, A3, 16:9, square, phone story); clip children; export unit | New (A4 board becomes a frame) | G-13 |
| Image upload | Drop, paste or pick; goes through `POST /files` and J-12; placeholder until processed | Exists (phone `own_photo`) | G-13 |
| Image crop | Non-destructive crop stored on the element | Exists (phone `crop`) | G-13 |

## 4. Keyboard shortcuts (web)

Cmd on macOS, Ctrl elsewhere. Every shortcut has a menu equivalent. A shortcut sheet opens with `?` (pattern from Plan Studio `a11y/ShortcutSheet.tsx`).

| Action | Keys |
|---|---|
| Select tool | V |
| Hand (pan) tool | H, or hold Space |
| Frame | F |
| Text | T |
| Sticky note | N |
| Rectangle, ellipse, line, arrow | R, O, L, Shift plus L |
| Comment | C |
| Undo, redo | Cmd plus Z, Cmd plus Shift plus Z |
| Copy, paste, cut | Cmd plus C, Cmd plus V, Cmd plus X |
| Duplicate | Cmd plus D |
| Delete | Delete or Backspace |
| Group, ungroup | Cmd plus G, Cmd plus Shift plus G |
| Bring forward, send backward | Cmd plus ], Cmd plus [ |
| To front, to back | Cmd plus Shift plus ], Cmd plus Shift plus [ |
| Lock, unlock | Cmd plus Shift plus K |
| Zoom in, out | Cmd plus =, Cmd plus minus |
| Zoom to fit, to selection, to 100 % | Shift plus 1, Shift plus 2, Shift plus 0 |
| Select all | Cmd plus A |
| Nudge | Arrows (1), Shift plus arrows (10) |
| Toggle grid, snap | Cmd plus ', Cmd plus Shift plus ' |
| Escape | Clear selection, leave text edit, cancel tool |

Shortcuts are suspended while a text field has focus. Browser zoom shortcuts are not captured outside the canvas area.

## 5. Context menus

| Target | Items |
|---|---|
| Empty canvas | Paste, Add frame here, Add note here, Zoom to fit, Show grid |
| Image | Cut, Copy, Duplicate, Crop, Replace image, Edit in Studio, Animate (G-18), Find similar products, Bring to front, Send to back, Lock, Delete |
| Product card | View product, Swap for similar, Show match label detail, Copy, Delete |
| Text, note, shape | Edit, Copy style, Paste style, Arrange, Lock, Delete |
| Frame | Rename, Set size, Export frame, Present from here, Duplicate frame, Delete frame |
| Multiple | Group, Align, Distribute, Arrange, Delete |
| Comment pin | Reply, Resolve, Copy link, Delete (own) |

On touch devices the same items appear in a bottom sheet after a long press.

## 6. Interior tools (G-14)

| Tool | What it places | Data | Honesty |
|---|---|---|---|
| Furniture | Product cards (photo, name, maker, size line) from the catalogue | `catalogue_products`, variants with `size_provenance` | Size line with data state (002 spec 2.2); no price while D-EC-0601 holds |
| Material | Swatch tiles from catalogue finishes and Collections materials | `catalogue_finishes` (`swatch_hex`, family, tone), `catalogue_finish_maps` | Swatch name always shown with the colour |
| Palette | 3 to 7 colour chips with names, extracted from a selected image or chosen from Collections colours | `file_features.dominant_colours`, `file_colour_families` | Names plus hex; never colour alone |
| Lighting | Lighting product cards and a mood note (daylight, evening) | Catalogue lighting, Collections lighting tags | Products use match labels |
| Inspiration | Collections items as images with their credit | `collection_items`, `content_licences` | Credit line stays attached; cannot be detached from the element |
| Texture | Tiled material image as a fill for a shape | Finish maps with licence | Licence must allow display |
| Arrangement | Layout presets for a frame (grid, hero plus four, triptych) | Pure layout in `packages/core` | none |
| Client presentation board | Frame preset with title block, project name, date, notes area; Present mode (exists on phone: `PresentScreen.tsx`) | Frame and elements | AI images keep "Made with AI" in present and export |

Product cards always show one of **Exact product**, **Similar product**, **AI approximation**, **Custom concept** when they come from a design; a card added straight from the catalogue is the product itself and shows no match label.

## 7. Asset import sources

| Source | How | Rights check |
|---|---|---|
| Collections | Import panel tab, search and filters from `07_COLLECTIONS.md` | `allowed_display`; credit attached |
| Studio | Kept versions of the project's rooms | Owner's own; AI label kept |
| Uploads | Drop, paste, picker; `POST /files` purpose for canvas images (G-13 adds a purpose; `board_photo` is refused today) | Moderation by J-12 |
| Catalogue | Furniture, material and lighting tools | `catalogue_source_permissions.allow_display` |
| Plans | Snapshot of a plan view (2D or 3D picture) linked to a plan version | Owner or plan member |
| Project assets | Any asset in the spine project | Rights snapshot from provenance |
| Existing boards | Board items (`board_items` kinds) | Owner |

## 8. Data model (proposed, G-13)

```
canvas_documents
  id, project_id (spine), owner_user_id, title, kind ('board' | 'presentation'),
  version (int, increments on each committed batch), thumbnail_file_id,
  migrated_from_board_id, created_at, updated_at, deleted_at

canvas_elements
  id, document_id, parent_id (frame or group), kind, z (fractional index string),
  x, y, w, h, rotation, locked, hidden, name,
  props jsonb (per kind: text, font, colour token, crop, stroke, frame preset),
  asset_id (project_assets) or file_id, product_id,
  created_by_user_id, updated_at, deleted_at

canvas_versions (named snapshots)
  id, document_id, version, label, snapshot_file_id, created_by_user_id, created_at

canvas_comments, canvas_comment_threads (or reuse the plan_threads pattern:
  anchor_kind, element_id, x, y, resolved_at)

canvas_exports (exports queue, like board_exports)
  id, document_id, frame_ids, format ('png' | 'jpg' | 'pdf'), status, stage, file_id
```

Element kinds: `frame`, `group`, `image`, `product`, `swatch`, `palette`, `text`, `note`, `shape`, `plan_snapshot`, `comment_pin` (pins may live in the comments table instead; G-15 decides).

A4 boards: each `boards` row with a `board_canvases` document migrates into a `canvas_documents` row with one A4 frame; `ItemPlacement` becomes an `image` or `product` element inside the frame; `LabelPlacement` becomes `text` with the same font and token colour. The old board stays readable until G-17 switches the phone to the new document.

## 9. Persistence model

1. **Server is the source of truth.** Every element is a row. The client keeps an in-memory scene and a local copy (IndexedDB on web, the documents directory on phone, as `apps/mobile/src/lib/editor/canvas-store.ts` does today).
2. **Writes are batched operations.** The client sends `{base_version, ops: [create | update | delete, element ids, changed fields]}` about 1 s after the last change (the phone editor already debounces 1 s). The server applies them in one transaction, bumps `version`, writes one `audit` style activity row per batch (not per op), and returns the new version.
3. **Conflicts before realtime.** If `base_version` is stale, the server merges field by field when ops touch different elements or fields, and returns 409 only for true conflicts (same field of the same element). The client shows the phone's existing conflict dialog: "This design changed on another device. Keep yours as a new version, or take theirs?" (002 spec 7.4).
4. **Retries.** 2 s, 5 s, 15 s, then a banner after three failures (the phone save machine `src/lib/editor/save.ts`).
5. **Named versions** are snapshots (scene JSON in storage, row in `canvas_versions`); restore creates a new version.
6. **Images** are referenced, never inlined; the canvas holds asset or file ids and requests display variants by signed URL.

## 10. Collaboration (D-G-06)

| Stage | What | Gate |
|---|---|---|
| Asynchronous (G-15) | Share links with roles (viewer, commenter, editor) from the project's 0065 people and roles; comments with threads, mentions, resolve; activity list; notifications `canvas_comment_added` | none |
| Realtime (G-16) | Yjs documents per canvas served by a small Hocuspocus service on Railway; presence, cursors, selection outlines; Postgres stays the durable store (the service writes element rows through the API's write path or a shared library, never a second schema) | D-G-06: new always-on service, founder approves cost |

Until G-16, two editors on one document work through the merge rule in section 9 point 3. The realtime service is the only always-on service Track G adds; it holds no member data beyond the canvas document and presence.

## 11. Performance budgets (targets)

| Measure | Target |
|---|---|
| Elements per document without degradation | 2,000 |
| Images per document | 300, loaded by viewport (only visible images fetch display variants; others use thumbs) |
| Pan and zoom | 60 frames per second on a recent laptop; 30 on the low-end Android phone |
| Time to first render of a 500-element document | under 1.5 s on desktop broadband |
| Save batch size | under 64 KB per batch typical |
| Export of one A4 frame to PDF | under 20 s on the `exports` queue |
| Memory | under 500 MB tab memory for the 2,000-element case |

G-13 adds a perf spec like `e2e/plan-perf.spec.ts` (pan, zoom, drag scenarios) to measure these; misses are recorded, not hidden.

## 12. Export (G-15)

| Format | Scope | How |
|---|---|---|
| PNG, JPG | Selection, frame, or whole board; scale 1x, 2x | Client render for selection (fast); server render on the `exports` queue for frames and boards (consistent output) |
| PDF | One frame per page, in frame order | Worker with `@tatva/pdf` and `pdf-lib`, like J-25 board export |
| Project bundle | Every export registered as a project asset of kind `export` | G-10 spine |

AI images keep the burned-in "Made with AI" mark in every export; product cards keep their match labels; credits stay under licensed images. Exports are private signed links (TTL per settings, like `features.board_export.url_ttl_seconds`). A sweep removes old export rows, as J-25 sweep does. The `exports` queue needs the missing `failed` handler fixed first (worker audit risk 4; G-26 or G-15).

## 13. Relation to existing canvases

| Existing | What happens |
|---|---|
| Phone A4 board editor (B-04) | Keeps working; its reducer, gestures, save machine and present mode become the phone renderer of the new model in G-17. Gesture rules (4 pt tap slop, 24 pt edge guard, 44 pt handles, one finger moves or pans, two fingers resize or zoom) carry over |
| `board_canvases.placements` | Migrated into `canvas_elements` (section 8) |
| Plan Studio `Canvas2D.tsx` | Stays separate (bounded plan in millimetres, `applyPlanCommand`). Shares only tokens and the shortcut sheet pattern |
| ARD workspace `DesignCanvas.tsx` | Stays the Studio stage; "Send to Canvas" moves a kept version across as an image element |
| 37 "canvas modes" idea | Superseded for the creative canvas (master plan section 9); `PlanScene` and SceneOp stay for plans |

## 14. Phone (G-17)

Touch subset: pan, zoom, select, multi-select, move, resize, rotate, duplicate, delete, layers list, align, frames, text, notes, images, products, comments (read and reply), present. Not on phone at first: rulers, custom guides, shapes beyond rectangle, copy between documents. Offline: edits save to the device and sync (existing behaviour). Heavy gestures run on the JS thread today (no Reanimated); G-17 measures on the low-end Android phone before adding Reanimated.

## 15. Accessibility

Keyboard reachable for every action; an outline view lists frames and elements in order with names (pattern from Plan Studio `PlanOutline.tsx`); elements announce kind, name, position and label ("Image, Made with AI, in frame Client view"); focus ring on the selected element; reduced motion disables animated zoom.

## 16. Acceptance (summary)

1. Every capability marked for G-13 in section 3 works on web with the shortcuts in section 4 and the menus in section 5.
2. Every element persists on the server; reload and a second device show the same document.
3. Imports from Collections, Studio, uploads, catalogue, plans and project assets work with rights checks.
4. PNG, JPG and PDF exports keep AI marks, match labels and credits.
5. Comments work with threads and resolve; realtime only after D-G-06.
6. Section 11 targets are measured and recorded.
