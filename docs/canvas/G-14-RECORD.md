# G-14 record: Canvas interior tools and asset import

Branch `claude/track-g-14-canvas-interior`, cut from `main` `32cf3dc3` on 25 Nov 2026, in the single Track G session under the founder's blanket authority of 24 Nov 2026. Seed 076, contracts 0.147.0, no migration. No stop-and-explain point was reached: plan snapshots are drawn on the device (no server render job), and no licensed picture is copied into a new file (elements reference the original file).

## 1. Rules recorded at build

- **Palette rule** (`packages/core/src/scene/interior.ts`): colours are sorted by weight, highest first. A colour closer than 24 (straight-line distance in RGB, where 0 is identical and about 441 is black to white) to one already kept counts as a near copy and is dropped. A palette keeps 3 to 7 chips. Each chip carries a name: the source's own name, or a plain word for its hue and lightness ("Deep green", "Light grey", "White"). Fewer than 3 distinct colours gives no palette. The figure 24 is a build-time choice, not a measurement.
- **Arrangement presets**: grid (square-ish columns), hero plus four (hero 60 per cent of the width, four on the right), triptych (three equal panels). All sit inside a 24-unit margin with half-margin gaps. They apply as one undoable batch of update ops.
- **Product card label**: a card from a design shows its match label (Exact product, Similar product, AI approximation, Custom concept); a card added from the catalogue shows none. The size line comes from `size_provenance`: "From the maker" for `manufacturer_confirmed`, "Estimated" otherwise. No price anywhere.
- **Plan snapshot**: `planSvg` from `@tatva/design` (the same drawing as the plan's SVG export), drawn to a PNG of at most 2000 pixels on its long side and uploaded as `canvas_asset`.

## 2. Built

- Contracts 0.147.0:
  - Flag `canvas_interior_tools` (needs `canvas_web`).
  - `CanvasImport` gains `collection_item`, `redesign_version`, `board_item`, `catalogue_product` (optional `match`), `catalogue_finish`, `plan_snapshot` and `palette`.
  - Image props gain `credit`, `credit_locked` and `source` (`CanvasSourceRef`, with `project_id` for Studio versions). Product props gain `name`, `size_line`, `match` and `from`; swatch props gain `family` and `finish_id`; plan snapshot props gain `file_id` and `title`.
  - New shapes: `CanvasImportList` and `CanvasImportTab`, and `CanvasFileVariant` for the file route.
  - Events `canvas_import_used`, `canvas_present_started`, `studio_sent_to_canvas`.
- Seed 076 adds `features.canvas_interior_tools`, stored off. Local and staging read it on; production keeps it off.
- API (`apps/api/src/modules/canvas-documents/`):
  - `resolveImport` places each source under the rights table:
    - Collections: the collection is live, the item is published and the licence allows display; the credit is locked onto the element.
    - Studio: the caller owns the version, or it is an asset of the document's project.
    - Uploads: the caller's own file.
    - Catalogue: a picture only under a live display permission (not revoked, not expired).
    - Plans: the plan owner or an active member, and the caller's own `canvas_asset` picture.
    - Project assets: from the document's project.
    - Boards: the board owner.
  - Palettes come from the picture's `file_features`.
  - `GET /canvas/documents/{id}/import-candidates?tab=` lists one tab of the panel.
  - `GET /canvas/documents/{id}/files/{fileId}` serves a picture on the document to any viewer, and re-checks the licence or catalogue permission on every read.
  - A locked credit cannot be changed or removed.
  - A picture already on the document may be placed again (copy, paste, duplicate).
- Web:
  - `ImportPanel` has seven tabs: Uploads and Project assets come with the canvas, the rest need the interior tools. Picking an item places it in the middle of the view, and each import steps down and to the right.
  - Plans are drawn on the device and uploaded first.
  - The editor draws swatches (name always shown), product cards (name, match label, size line, no price), plan snapshots and credit lines.
  - The frame menu has Arrange as grid, Arrange as hero and four, and Arrange as three panels. Studio pictures get Edit in Studio, and pictures get Make a palette.
  - Present mode shows frames top to bottom, then left to right. The arrow keys, Space and Page keys move between frames, Escape leaves, the tools hide, and the frame fits again when the window changes size.
  - `SendToCanvas` in the Studio version toolbar sends to a new canvas or one the member can edit.
  - The canvas page passes the interior switch to the editor.
- Fixes to G-13:
  - The editor's pointer setup waited on a stage that could load after the document (a load race); it now re-runs when the stage is ready.
  - Pictures were served only to their owner, so shared canvases could not show other members' pictures; the canvas file route fixes this.
  - The G-04 site-nav test still assumed `canvas_web` did not exist; it now checks both states.

## 3. Tests and results

- `packages/core` scene: 15 passed (palette, presets, labels, size line).
- `packages/contracts`: 524 passed.
- `apps/api` `canvas-interior.e2e.test.ts` (7, new) and `canvas-documents.e2e.test.ts` (9): 16 passed. The new tests cover:
  - The switch.
  - A finish as a swatch, and the candidates list.
  - A board swatch, refused to a stranger.
  - A palette, and the too-few-colours refusal.
  - A plan snapshot, refused to a non-member.
  - The locked credit.
  - The file route for a viewer, refused to a stranger and for a picture not on the document.
- Route coverage and rate-limit coverage: 20 passed.
- `apps/web` canvas and Studio unit tests: 172 passed, including the new `interior.test.ts` (tabs, bodies, Present order, interior menu items, snapshot size).
- Browser, `e2e/canvas-interior.spec.ts` plus the two G-13 canvas specs, desktop, 1 worker: 3 passed. Screenshots are in `docs/canvas/G-14-shots/`: the import panel and Present mode at 1280, 768 and 375 px.
- Repo-wide run of the check's lint, typecheck and test steps (`turbo run lint typecheck test`), with the db and worker suites run again after the local services came back:
  - Fixed here:
    - Two G-13 lint errors (one assertion in the canvas service, one in J-56).
    - A G-13 test type error.
    - The G-04 site-nav test.
    - The G-10 spine schema test: since 0077 it needs a real canvas document.
    - The sample-content test: it needed G-11's four image switches.
  - Not caused by G-14, left as found:
    - Storage-bound suites cannot run locally: local SeaweedFS answers "internal error" to every write (TD-70). This covers db sample-content seeding and the pilot run, and 41 worker tests (J-12, J-15, J-16, J-25, J-33, J-36, J-39, crop render, purges).
    - db "TB-2 seed 020" never-says.
    - Worker deletion diff (`spatial_captures.updated_by_user_id`).
    - Worker TB-2 measurement notes.
    - Web copy lint: 5 em dashes in spatial screens.
    - Four Plan Studio canvas tests time out under the parallel run.
    - Lint errors in collections, the contracts `workspace-engine.test.ts` and the db `collections-schema.test.ts`.
    - Token lint: one raw colour in StudioTools (G-12) and two in `studio.module.css`.
    - `pnpm format:check`: 203 files across the repo were unformatted before this step, so `pnpm check` stops at its first step.

## 4. Not built yet, and why

- **API tests not written for these sources:** collection item, catalogue product and Studio version. The code is in place, but their database fixtures (staff, licences, makers, sources, permissions) are large. These are the next tests to write.
- **Import route bookkeeping:**
  - Provenance: BUILT in the gaps pass. A Collections design, catalogue product or Studio version imported into a project's canvas is listed once in the project's assets, with `provenance.origin = canvas_import`, when the importer may edit the project. Test: `apps/api/test/canvas-documents.e2e.test.ts`.
  - Idempotency key on the import route: BUILT in the gaps pass. With an `Idempotency-Key` the new elements get ids derived from the key, so a retried import answers the same elements and places nothing twice; the web client sends one key per placement. Test: `apps/api/test/canvas-documents.e2e.test.ts`.
- **Product cards:**
  - Maker name: BUILT in the gaps pass (`props.maker`, written at import, drawn as "by {maker}").
  - Missing menu items: View product, Swap for similar, Show match label detail.
  - "No longer listed": BUILT in the gaps pass. The document read adds `notices` for product cards whose product was retired ("No longer listed") or whose catalogue picture permission was withdrawn ("Picture no longer available"). Test: `apps/api/test/canvas-documents.e2e.test.ts`.
- **Licences:** for catalogue product pictures, see the notice above. A withdrawn Collections or library licence on a plain image still does not show "No longer available". The picture stops loading (the file route refuses it) and the empty tile shows.
- **Presentation frame preset:** BUILT in the gaps pass. "Add title block" on a frame's menu adds the frame name, the canvas name, today's date and a notes box along its bottom, in one undoable step (`titleBlockOps`, test in `layout-tools.test.ts`). Texture fill is still not built.
- **Plans:** "Open plan" and "Newer version available" are not built. A plan snapshot is 2D only.
- **Import panel:**
  - Collections search and filters, and palettes from Collections colour families, are not built.
  - Dragging from the panel is not built; picking an item is the only way to place it.
  - Catalogue and Collections items list by name without thumbnails: the file route serves only the owner, and the canvas file route serves only pictures already on the document.
  - At phone widths the panel hides, like the outline. Phone canvas editing is G-17.
- **Edit in Studio:** it opens the Studio project, not the exact version, and a Studio result does not come back as a new element by itself.
- **Not checked:** the founder's phone walk; real-device checks.
