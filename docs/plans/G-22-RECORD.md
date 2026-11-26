# G-22 record: Plan editor and 3D gaps

Branch `claude/track-g-22-plan-tools`, cut from GitHub `main` after G-21 on 26 Nov 2026, in the single Track G session. Seed 085 (three switches off; 084 went to AIA-6), contracts 0.154.0, no migration. `PlanScene` stays `plan-2`: both new fields are optional.

## 1. Inspect-first answers

- **Already built before G-22.** These were checked and reused, not rebuilt:
  - The tape measure with "Keep as dimension" (DS-029).
  - Automatic room sizes (`roomSizeLines`).
  - Catalogue furniture by true size with clearance checks (`plan/furniture/catalogue.ts`, `clearance.ts`, behind `PLAN_STUDIO_FURNITURE`).
  - Per-room floor and wall finishes (`PlanRoomFinishes`, `roomFinishHex`).
  - Furniture rotation and snapping (`plan/furniture/tool-ops.ts`).
- **SD-28.** Not re-examined in this session. Catalogue binding stays behind the existing `PLAN_STUDIO_FURNITURE` switch, unchanged.
- **TD-35.** The new tools live in new files. `Editor.tsx`, `Canvas2D.tsx`, `View3D.tsx` and `AnnotationLayer.tsx` only gain wiring:
  - `packages/design/src/plan/view3d-extras.ts`.
  - `apps/web/src/components/plan-studio/3d/View3DTools.tsx`.
- **No `cameras[]` existed** in any contract.

## 2. What was built

- **Contract (0.154.0).** Optional `PlanRoom.ceiling_height_mm` (2,100 to 6,000 mm). Optional `PlanScene.cameras` (up to 20 `PlanCamera`: name, floor, orbit or walk, target, turn, tilt, distance or eye, in millimetres). Old plans parse unchanged (tested).
- **Running dimensions** (`runningDimensions`). One line per wall, plus the floor's overall width and depth. The "Wall lengths" switch in the 2D toolbar controls it, on this device only.
- **Ceilings** (`ceilingSlabs`). One slab per closed room at its own height or the clear height. Hidden in orbit and isometric (they would hide the rooms) and shown in walk; the "Ceilings" switch changes that. A ceiling below a door head is reported by `lowCeilingDoors`.
- **Door leaves** (`doorLeafSlabs`). Hinged doors stand open at 60 degrees on the side they open into. Sliding doors and plain openings have no leaf.
- **Sun** (`sunAt`). The sun at an hour of today, from the SI-001 solar module, turned by the plan's north. With no known city it uses central India; with no north, the sheet top is north. Both are said in words. Night dims the sun. "Light mood sun" puts the mood's sun back.
- **Saved views.** "Save this view" keeps a named view with the plan as an undoable change. Each saved view can be opened again or removed.
- **Precision sentence** under the 3D tools: "A model of your plan for ideas, not a photo or a construction drawing."
- **Switches.** `plan_tape_measure`, `plan_ceilings`, `plan_saved_cameras` (web variables `PLAN_TAPE_MEASURE`, `PLAN_CEILINGS`, `PLAN_SAVED_CAMERAS`). On in local and staging, off in production.

## 3. Tests

- Design: `view3d-extras.test.ts` has 7 tests:
  - Ceilings, including a room's own height.
  - The low-ceiling check.
  - `plan-2` validity with the new fields.
  - Door leaf width and height.
  - Sun at noon, at night and in the morning in Bengaluru, turned by north, with central India named.
  - Running dimensions.
  - Saved views.
- Design suite: 2,571 passed.
- Web: `plan-tools.test.ts` covers the orbit and walk camera round trip and the switch defaults.

## 4. Not done (gaps)

- **Walk path recording** (task 10) was not built: it only feeds G-20's walkthrough video, which the founder skipped.
- **Phone 3D** is skipped on F-7; the phone keeps "Open on the web".
- **Tape measure extras: built (gap close-out, 26 Nov 2026), behind `plan_tape_measure`.** In the measure panel, two points clicked on two parallel walls give the clear distance between their faces (`clearBetweenWalls` in `view3d-extras.ts`: centre-line distance less half of each wall's thickness; it says why when the walls are not parallel, the same wall or do not face each other). Three or more points (Shift-click) give the area of the shape, closed back to the first point (`shapeAreaMm2`), in m² and sq ft. Each line carries the plan's precision words from its weakest wall state (`weakestWallState`, "Estimated: measured on the plan. Check on site before anything is made."). UI: `tape-words.ts`, `TapeExtrasLines.tsx`. Tests: `packages/design/src/plan/tape-extras.test.ts`, `apps/web/src/components/plan-studio/tape-words.test.ts`.
- **Ceiling height in the inspector: built (gap close-out, 26 Nov 2026), behind `plan_ceilings`.** The room inspector has a "Ceiling height" field (any length unit; empty means the plan's height, shown as the placeholder). It writes `PlanRoom.ceiling_height_mm` through `update_room` (new optional `ceiling_height_mm`, null clears it); heights outside 2,100 to 6,000 mm, the contract's own bounds, are refused with a message. UI: `CeilingHeightField.tsx`. Tests: `packages/design/src/plan/tape-extras.test.ts` (command and schema bounds), `apps/web/src/components/plan-studio/reading-turn.test.tsx` (field parsing).
- **Not run:** Playwright specs (`plan-measure`, `plan-ceilings`, extended `plan-3d`), the `plan-perf` before and after, and screenshots at 375, 768 and 1280 px.
