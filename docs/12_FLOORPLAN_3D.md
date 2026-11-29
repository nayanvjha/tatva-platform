# 12 Floor plans and 3D (G-21, G-22, G-23)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Facts carry paths; **Proposed** marks design. Numbers are reserved at build time.

## 1. Precision statement (shown to members, and binding on every G-21 to G-23 screen)

Tatva plans and 3D models are **conceptual**. They help a homeowner think, compare and talk to a professional. They are not engineering-grade drawings, not structural or services designs, and not fit for approval or construction without a registered professional checking them. Every measurement read from an uploaded drawing is only as good as the reference the person set. Exports (DXF, IFC, PDF, BOQ) carry this sentence in their title block, header or first row.

This matches existing rules: "never present a pixel distance as a measurement" (`packages/design/src/capture/scale.ts` header), the wall finder's "must be checked by the person" (`packages/design/src/plan/detect.ts` header), and the execution-approval wording held for counsel (`features.plan_execution_approval`, off).

## 2. What exists

| Area | State | Evidence |
|---|---|---|
| Plan model | `PlanScene`, schema `plan-2`, root scene by D-EC-04 and ADR 0009 | `packages/contracts/src/plan.ts` line 404; `docs/adr/0009-plan-scene-is-the-home-record.md` |
| Engine | Deterministic, "no framework, no I/O"; all edits through `applyPlanCommand` | `packages/design/package.json`, `packages/design/src/plan/commands.ts` |
| Web editor | Plan Studio: walls, nodes, openings, rooms, columns, levels, furniture (behind `PLAN_STUDIO_FURNITURE`), annotations, dimensions, site, Vastu zones; undo and redo | `apps/web/src/components/plan-studio/Canvas2D.tsx` (2,383 lines), `Editor.tsx` (dimension tool line 187) |
| Storage | Browser IndexedDB first; account save to `home_plans` and `home_plan_versions` when signed in | `apps/web/src/components/plan-studio`, migration 0039 |
| Upload underlay | PNG, JPEG, PDF (first page via `pdfjs-dist`), browser only, nothing sent to a server | `apps/web/src/components/plan-studio/upload.ts` |
| Wall finder | Experimental, deterministic, horizontal and vertical walls only, confidence per wall, provenance `extracted` | `packages/design/src/plan/detect.ts` |
| Capture and confirm gate (SI-003) | Scale from one reference line; confirm boundaries, room types, entrance, north; nothing scored until confirmed | `packages/design/src/capture/scale.ts`, `capture/confirm.ts`; table `spatial_captures` (0069); routes `GET|PUT /plans/:id/spatial-capture`; web `SpatialCaptureConfirm.tsx` |
| Text to plan | Brief read, interpret and generate (Claude through the gateway; generator v1 or v2) | `apps/api/src/modules/plans/plan-brief.service.ts`, `plan-interpret.service.ts`, `plan-ai.service.ts` |
| 3D | `View3D.tsx` (three 0.187): walls with openings cut, floors per room, glass, plan floor and wall styles, lighting presets, camera presets, orbit, isometric, first-person walk with collision, compare with linked cameras, isometric fallback when the first frame is slow | `View3D.tsx` lines 44 to 160; `View3DPresets.tsx` |
| Exports | SVG, PNG, DXF per floor (layer standard DS-062), plan JSON, browser print, architect pack ZIP with summary PDF, server drawing sheets (J-39), spatial snapshot PDF (SI-006) | `ExportDialog.tsx`, `packages/design/src/dxf/*`, `apps/worker/src/jobs/plan-sheets.ts`, `jobs/spatial-snapshot.ts` |
| glTF | Binary glTF writer for the room designer scene (`DesignSceneAny`), not for `PlanScene` | `packages/design/src/export-gltf.ts` |
| BOQ | Quantities by room, no prices (`BoqView.tsx`), estimate bands by trade (`EstimateView.tsx`) | `packages/design/src/plan/boq.ts`, `quantities.ts` |
| Spreadsheet | XLSX **reading** only (supplier sheets) | `packages/storage/src/sheet.ts` |
| Not present | DXF import, DWG, IFC, ceilings in the plan 3D view (grep finds no `ceiling` in `View3D.tsx`), video capture, phone 3D (F-7) | grep; `existing-plans` survey |

## 3. Inputs (G-21)

| Input | Path | Server? | Notes |
|---|---|---|---|
| PDF | Existing browser render of page 1 with `pdfjs-dist`; **Proposed**: page picker for multi-page sets, and a vector path: when the PDF page holds vector line art, read its path operators into line segments (more exact than a raster) | Optional: account save stores the original as a private `plan_source` file (new purpose) | Text on the page (room names, dimensions) read with `pack/pdf-text.ts` patterns as hints, never as facts |
| JPG, PNG | Existing underlay; wall finder runs on a greyscale copy | Optional storage as above | J-12 sniff rules apply on upload |
| DXF import | **Proposed** (folds AE-09): parse LINE, LWPOLYLINE, POLYLINE, ARC, INSERT, TEXT, MTEXT, DIMENSION in TypeScript in `packages/design/src/dxf/read.ts`; units from `$INSUNITS`; layer names matched to the DS-062 layer standard first, then to common names; walls inferred from parallel line pairs | No: parsed in the browser; file stored only on account save | Exact scale when `$INSUNITS` is set; otherwise the person sets scale like an image |
| DWG | **Conversion only** per D-AE-07: DWG goes through a conversion service (Autodesk APS or ODA, chosen later) to DXF, then the DXF path. No desktop AutoCAD, no LibreDWG | Yes, a new vendor holding member drawings: stop-and-explain point; gated on the founder's vendor choice | Shown as "DWG: not available yet" until decided |
| Sketch (photo of a hand drawing) | Image path, with the wall finder tuned for hand lines (lower thickness threshold, angle snapping); low confidence expected and shown | Optional | Confidence labels matter most here |
| Text | Existing brief and generator paths | Yes (Claude) | Already behind `features.plan_generation` and AI switches |

Upload limits: PDF and images use the 15 MiB file cap (`files_size_ck`); DXF gets a per-purpose cap (setting, value from measured files at build).

## 4. Analysis with confidence and manual correction (G-21)

Reuse, do not duplicate: the SI-003 capture session and confirm gate are the correction flow for every uploaded input.

1. **Read**: deterministic first. Wall finder (`detect.ts`) for rasters; DXF reader for vectors. **Proposed** optional AI reading: a vision call (`analyseImage`, Claude) that proposes room names, door and window positions and room types as structured JSON, merged as suggestions with provenance `ai_suggested` (new value beside `extracted`). It never sets a dimension; scale always comes from the person's reference or the DXF units.
2. **Confidence per element**: walls already carry a confidence from run solidity and length. **Proposed**: every element in an uploaded plan carries `confidence` 0 to 1 and `provenance` (`extracted`, `ai_suggested`, `import`, `user`). The editor shows three bands (high, check, low) by colour and icon, never a raw number. Band cut-offs are settings, calibrated with the console's spatial calibration page (`/spatial`, `GET|PUT /admin/spatial/calibration`).
3. **Correct**: the person fixes walls, adds missing doors and windows, names rooms. Any edit sets provenance `user` and confidence 1.
4. **Confirm**: the existing gate (`capture/confirm.ts`): scale set, boundaries confirmed, room types confirmed, entrance and north set. Until then measurements, BOQ, Vastu and spatial scores show "confirm your plan first".
5. **Save**: the confirmed scene becomes a normal `home_plan_versions` row with a note "from upload", and the capture state is kept in `spatial_captures`.

Precision label on every uploaded plan: "Read from your drawing. Check every wall against the real home."

## 5. Editor gaps (G-22)

| Gap | Today | Proposed |
|---|---|---|
| Measurement tool | A dimension tool that adds persistent dimension annotations exists (`Editor.tsx` line 187, `packages/design/src/plan/dimensions.ts`) | A transient tape-measure: point to point, wall to wall (perpendicular), and area of a drawn polygon; nothing saved unless "keep as dimension" is pressed |
| Dimensions | Annotation dimensions | Automatic running dimensions along each wall (toggle), room size labels in m and ft, overall dimensions per floor; DXF and sheets pick them up |
| Dimension rules (W1.04, D-S2-0401) | Overall width and depth over the outer wall faces (`outerExtents`); wall runs along the centre line (the typed length); room sizes inside faces | The same numbers on screen, PDF sheets, SVG and DXF; stored dimension lines on every output; " est." on estimated lengths (D-DS-214) |
| Furniture placement | Generic furniture behind `PLAN_STUDIO_FURNITURE` (off on staging while SD-28 is open) | Catalogue binding: place a real `catalogue_variants` item by its `width_mm`, `depth_mm`, `height_mm` (0050), with clearance checks from the engine; generic boxes remain for unbound items. Folds AE-13 thinking; one catalogue system (D-AE-10) |
| Snapping | Walls and nodes | Snap furniture to walls and to other furniture; rotate in 15 degree steps; show clearance rings |
| Materials | Plan floor and wall styles (`finishes.ts`) | Per-room floor and wall finish from `catalogue_finishes` where licensed; otherwise the plan's generic finishes |
| Ceilings | Not in the plan 3D view | Ceiling height per room (exists in the room designer scene as `ceiling_height`, `view3d.ts` line 47); add to `PlanScene` rooms as an optional field with a default, rendered in 3D with a toggle |

## 6. 3D (G-22)

| Element | Today (`View3D.tsx`) | Proposed |
|---|---|---|
| Walls | Yes, with openings cut | Keep |
| Floors | Yes, per room with style | Material from catalogue finish where bound |
| Ceilings | No | Optional, toggled, off in walk by default if it hides too much on low-end phones |
| Openings | Yes, glass in windows | Door leaves as simple boxes at an open angle |
| Furniture | Boxes (`furnitureBoxes`) | Low-poly models for bound catalogue items where the item has a licensed 3D slot (console product detail has "3D slots"); boxes otherwise |
| Materials | Plan styles (`planMaterial`) | Colour and roughness from the finish; no photographic textures until licensing is settled |
| Lighting | Presets (`LIGHTING_PRESETS`) | Keep; add time-of-day sun from `@tatva/design/solar` (already used by spatial simulation) |
| Cameras | Presets, linked cameras for compare | Named saved cameras per plan version (stored in the scene, proposed `cameras[]` from 37/03) used by renders (G-11 `plan_render`) and walkthroughs (G-20) |
| First-person walk | Yes, eye height 1,600 mm, collision, doorways pass, windows do not | Keep; add path recording for G-20 |
| Phone | No 3D in the app | Gated on F-7 (AE-08 spike); phone opens 3D on the web |

## 7. Exports (G-23)

| Format | State | Proposed work | Where it runs |
|---|---|---|---|
| IFC4 | Missing | Per **D-G-08**: write IFC4 from `PlanScene` with `web-ifc` (MPL-2.0) in the worker: `IfcProject`, `IfcSite`, `IfcBuilding`, `IfcBuildingStorey` per level, `IfcWallStandardCase` with `IfcOpeningElement` and hosted `IfcDoor` and `IfcWindow`, `IfcSpace` per room with name and area, `IfcSlab` for floors, `IfcFurnishingElement` boxes. Property set `Pset_TatvaProvenance` with provenance and confidence. No IDS validation claimed until a validator is chosen | Worker, `exports` queue, `plan_exports.kind = 'ifc'` (new value) |
| DXF | Exists, per floor | Add running dimensions and the precision sentence in a title block | Browser (exists) |
| SVG | Exists (browser) | Add precision sentence; keep | Browser |
| PDF sheets | Exists (J-39) and spatial snapshot (SI-006) | Add the precision sentence to the title block if missing | Worker |
| PNG | Exists (canvas `toBlob`, 3D picture) | Keep | Browser |
| BOQ spreadsheet XLSX | Missing (reading only) | Write XLSX from `boq.ts` quantities: one sheet per floor plus a summary; columns item code, description, unit, quantity, room, source (measured from plan or assumed); no prices unless a published rate card is attached (rate cards need staff publish, `rate_cards`); first row the precision sentence. A small dependency-free writer beside `packages/storage/src/sheet.ts` (zip with Node `deflateRawSync`), or a vetted library chosen at build | Worker, `plan_exports.kind = 'boq_xlsx'` (new value) |
| glTF | Exists for the room designer scene only | Optional: a `PlanScene` glTF writer reusing `export-gltf.ts` patterns, for professionals who want a mesh | Browser |

`plan_exports_kind_ck` today allows `sheets` and `spatial_snapshot` (0068); G-23 adds `ifc` and `boq_xlsx` in one migration. File purpose `plan_export` (0043) is reused. Sweep J-39 covers the new kinds by age.

## 8. Data model touch points

- `PlanScene` (contracts, `plan-2`): optional `confidence` and `provenance` per element, optional `ceiling_height_mm` per room, optional `cameras[]`. Schema stays `plan-2` if every addition is optional; otherwise `plan-3` with an upgrader, a stop-and-explain point because the plan is the scene source of truth.
- New file purposes `plan_source` (uploaded original drawing) and, if DWG is approved, `plan_source_dwg`.
- `plan_exports.kind` gains `ifc`, `boq_xlsx`.
- Detail in `docs/database/DATA_MODEL.md` section 8.

## 9. Acceptance (summary)

G-21: a PDF, JPG, PNG, DXF or sketch becomes an editable plan with a confidence band on every element and passes through the confirm gate before any measurement shows; DWG shows "not available yet". G-22: tape-measure, running dimensions, catalogue furniture placement and ceilings work on web, and the walk can record a path. G-23: IFC4 opens in at least one free IFC viewer chosen at build (named in the record), BOQ XLSX opens in a spreadsheet program, and every export carries the precision sentence. All behind `features.plan_import`, `features.plan_editor_v3`, `features.plan_ifc`, `features.plan_boq_xlsx`, off in seeds.
