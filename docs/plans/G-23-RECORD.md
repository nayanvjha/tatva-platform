# G-23 record: professional exports (IFC4, BOQ spreadsheet, precision sentence)

Branch `claude/track-g-22-plan-tools` (continued), on GitHub `main` after G-22, 26 Nov 2026, in the single Track G session. Seed 087 (two switches off; 086 went to AIA-7), contracts 0.155.0, no migration.

## 1. Decisions (under master plan 8.1)

- **D-G-08 (IFC route).** The default was `web-ifc` in the Node worker. Decided instead: write IFC4 as STEP text in TypeScript (`planIfc`, `packages/design/src/plan/ifc.ts`), in the browser beside the DXF and SVG exports.
  - **Why:** Plan Studio keeps plans on the device. The file is small, deterministic text. It needs no WASM in the single worker, no server job and no migration.
  - `web-ifc` **0.0.79** (MPL-2.0, published 11 Nov 2026, the newest release at least two weeks old) is a **test-only** dependency of the worker. It reads every export back, counts its entities and builds its meshes. It is not shipped in any image.
  - **The viewer used:** `web-ifc` 0.0.79 is the engine behind the free That Open viewers. No desktop viewer was opened in this session (house rule: no app checks on the laptop). The founder or a professional should open one export in a desktop viewer such as BIMvision or the That Open web viewer.
- **XLSX route.** A dependency-free writer (`packages/design/src/export/xlsx.ts`): a stored (uncompressed) zip with inline strings and numbers as numbers. It is browser and Node safe, with no licence to track. Tatva's own reader (`@tatva/storage` `readXlsx`) reads it back in tests.
- **No server export kinds.** `plan_exports_kind_ck` is unchanged, and there are no `ifc` or `boq_xlsx` server jobs, routes, project asset rows or `failed` handler. These matter only when the server makes plan exports. That fits with the account plan sheets (DS-063) later.

## 2. What was built

- **`planIfc`:**
  - IfcProject, IfcSite, IfcBuilding, one IfcBuildingStorey per floor at its elevation.
  - IfcWall per wall (a box on its centre line at the floor's clear height, SOLIDWALL or PARTITIONING).
  - IfcOpeningElement per opening, with IfcDoor or IfcWindow filling it.
  - IfcSpace per closed room (name, type, net floor area in `Qto_SpaceBaseQuantities`), an IfcSlab floor per room, IfcFurnishingElement boxes.
  - `Pset_TatvaProvenance` (source, confidence) on walls, doors and windows.
  - Millimetre units, deterministic GlobalIds, and the precision sentence in `FILE_DESCRIPTION`. "Not confirmed" is added for an uploaded plan with unconfirmed walls.
- **`boqXlsx`:**
  - A summary sheet: the precision sentence in row 1, then the title, the time and the disclaimer, and every item added up across the home as a number.
  - One sheet per floor: item code, description, unit, quantity (a number), room, source (with the caution text when a length was estimated or read from an image), formula.
  - "No rooms" for an empty floor. No price, rate or amount (D-EC-0601).
- **Precision sentence** (`PLAN_PRECISION_SENTENCE` in contracts, from `12_FLOORPLAN_3D` section 1):
  - DXF: in the title block notes.
  - SVG: a third title line and the drawing's `<desc>`.
  - IFC: in the header.
  - XLSX: in row 1 of every sheet.
  - Export dialog: shown above the new cards.
  - The 19 golden plan outputs were regenerated. The only changes are the added sentence and the taller DXF notes and SVG title area (checked in the diff).
- **Export dialog.** "BOQ spreadsheet (XLSX)" and "IFC4 model" cards, behind `plan_export_boq_xlsx` and `plan_export_ifc` (web variables `PLAN_EXPORT_BOQ_XLSX`, `PLAN_EXPORT_IFC`; on in local and staging, off in production).

## 3. Tests

- **Worker:** `test/plan-exports-pro.test.ts` has 5 tests.
  - `web-ifc` opens the IFC as IFC4, with storeys, walls, doors and windows equal to the plan, each opening filled, every room name a space, and property sets; meshes build for every wall.
  - The IFC is the same for the same plan.
  - The XLSX reads back with the sentence in row 1, totals as numbers, a sheet per floor, quantities as `<v>` numbers and no price columns; the bytes are the same for the same BOQ.
  - The precision sentence is in the DXF, SVG and IFC.
- **Design suite:** 2,571 passed.
- **Web:** `export-pro.test.tsx` checks that the cards are hidden when off, the downloads and their types, and the switch defaults. Plan Studio: 904 passed.

## 4. Not done (gaps)

- **Server-side IFC and XLSX jobs** (tasks 1, 3, 5, 9, 10): not built; see the decision above.
- **Running dimensions in DXF** (task 7): **built (gap close-out, 26 Nov 2026).** `PlanDxfOptions.runningDims` writes `runningDimensionLines` (from `view3d-extras.ts`, the same lines the 2D canvas draws) on a new standard layer DIMENSIONS (colour 2), with " est." on estimated lengths. The export dialog passes it only when the `plan_tape_measure` switch and the "Wall lengths" toggle are both on, and says so on the DXF card. Off by default, the file is byte for byte as before (the existing DXF and golden tests pass unchanged; no fixture was regenerated). Tests: `packages/design/src/dxf/running-dims.test.ts`; `dxf.test.ts` lists the new layer in the standard.
- **PDF sheets and the spatial snapshot:** not checked for the sentence. Both are server exports with their own disclaimers.
- **Rate columns:** none. No published rate card is attached anywhere yet.
- **Evidence not run:** Playwright, the desktop viewer check, and screenshots at 375, 768 and 1280 px.
