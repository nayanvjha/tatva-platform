# G-22: Plan editor and 3D gaps

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-22-plan-editor-3d-gaps` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-22` |
| Depends on | G-21 (confidence and provenance on `PlanScene`, upload flow) |
| Gate | none for web. Phone 3D is gated on **F-7** (AE-08 spike) and is not built here. Furniture placement on staging also depends on SD-28 (why `PLAN_STUDIO_FURNITURE` is off); record its state |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect no migration (all additions live in the `PlanScene` contract), possibly one seed for flags, contracts minor bump |
| Flags | `features.plan_tape_measure`, `features.plan_ceilings`, `features.plan_saved_cameras`; all seeded off, on for local and staging only. Catalogue furniture binding stays behind the existing `PLAN_STUDIO_FURNITURE` switch in `apps/web/src/lib/web-features.ts` |
| Docs to read | `docs/12_FLOORPLAN_3D.md` sections 1, 2, 5, 6, 8; `docs/database/DATA_MODEL.md` section 8; `docs/testing/TEST_STRATEGY.md` section 3 (G-22 row); TD-35; `/Volumes/Crucial/Tatva/TATVA-DOCS/37-AI-ENGINE-AND-CANVAS/15-IMPLEMENTATION-PROMPTS/AE-13-CATALOGUE-REGISTRY-AND-BINDING.md` (binding ideas) and `AE-08-PHONE-3D-SPIKE.md` (phone 3D gate); G-21 record |

## 1. Objective
Plan Studio gains the tools a homeowner and a professional expect from a plan editor: a transient tape-measure, automatic running dimensions and room size labels, real catalogue furniture placed by its true size with clearance checks, snapping and rotation for furniture, per-room floor and wall finishes, ceilings in 3D, simple door leaves, named saved cameras, time-of-day sun, and a recorded walk path that G-20 turns into a walkthrough video. Everything stays conceptual and carries the precision sentence.

## 2. Inspect first
- Editor and canvas: `apps/web/src/components/plan-studio/Editor.tsx` (2,588 lines; dimension tool near line 187), `Canvas2D.tsx` (2,383 lines), `canvas/*` layers, `Inspector.tsx`, `ShortcutSheet.tsx`, `PlanOutline.tsx`.
- Engine: `packages/design/src/plan/commands.ts` (`applyPlanCommand`), `plan/dimensions.ts`, `plan/finishes.ts`, `plan/guides.ts`, `plan/furniture/`, `plan/boq.ts`, `packages/design/src/quantities.ts`, `packages/design/src/solar/`.
- Furniture: `apps/web/src/components/plan-studio/FurniturePicker.tsx`, `FurniturePanels.tsx`, `furniture-flag.tsx`, tests `furniture-catalogue.test.tsx`, Playwright `apps/web/e2e/plan-furniture-catalogue.spec.ts`; catalogue dimensions on `catalogue_variants` (`width_mm`, `depth_mm`, `height_mm`, migration 0050); finishes `catalogue_finishes`, `catalogue_finish_maps`.
- 3D: `apps/web/src/components/plan-studio/View3D.tsx` (no `ceiling` today), `View3DPresets.tsx`, `LIGHTING_PRESETS`, `furnitureBoxes`, `planMaterial`; the room designer's ceiling handling in `packages/design/src/view3d.ts` (around line 47, `ceiling_height`).
- Contract: `packages/contracts/src/plan.ts` (`PlanScene`, `plan-2`).
- Tests to keep green: `apps/web/e2e/plan-3d.spec.ts`, `plan-compare-3d.spec.ts`, `plan-perf.spec.ts`, `plan-furniture*.spec.ts`.
- Record: SD-28 state, where each new tool should live so the two large files do not grow (TD-35), and whether `cameras[]` already exists in any contract.

## 3. Dependencies and gates
- Stop if G-21 is not DONE.
- Phone 3D (F-7) not recorded: skip and list; the phone keeps "Open on the web" for 3D.
- If SD-28 is still open, furniture binding is built and tested on local but stays off on staging; record.

## 4. Tasks
1. **Tape-measure tool** (new file under `plan-studio/tools/`): point to point, wall to wall (perpendicular), area of a drawn polygon; shows millimetres or feet and inches per the member's unit; nothing saved unless "Keep as dimension" is pressed (which calls the existing dimension command). Shortcut added to the shortcut sheet.
2. **Running dimensions.** Toggle that draws dimensions along each wall and overall dimensions per floor, computed in `packages/design/src/plan/dimensions.ts`; room size labels in metres and feet; DXF and sheets pick them up when on.
3. **Catalogue furniture binding.** Place a `catalogue_variants` item by its real size through an engine command; clearance checks from the engine (walk space in front of beds, wardrobes, kitchen counters, with rules cited from the existing rules files, not invented); generic boxes remain for unbound items. One catalogue system (D-AE-10).
4. **Furniture snapping.** Snap to walls and other furniture, rotate in 15 degree steps, show clearance rings when selected.
5. **Per-room finishes.** Floor and wall finish from `catalogue_finishes` where the licence allows display; otherwise the plan's generic finishes from `finishes.ts`.
6. **Ceilings.** Optional `ceiling_height_mm` per room in `PlanScene` with a default; rendered in 3D with a toggle; off in walk mode by default if it hides too much on low-end devices (measure and record).
7. **Door leaves** as simple boxes at an open angle in 3D.
8. **Saved cameras.** Optional `cameras[]` per plan version (name, position, look-at, field of view); "Save this view" in 3D; used by G-11 `plan_render` and G-20.
9. **Sun.** Time-of-day sun position from `@tatva/design/solar` with the plan's north; a slider in 3D lighting.
10. **Walk path recording.** In walk mode, "Record path" stores keyframes (position, look-at) at a fixed interval in the plan version, ready for G-20.
11. **Split when touched (TD-35).** New tools go in new files; any change inside `Editor.tsx` or `Canvas2D.tsx` is a small wiring change. Do not refactor for its own sake.
12. **Precision sentence** on the 3D view footer and any new print surface.

Files likely touched (confirm in section 2; names are proposals):
- `packages/contracts/src/plan.ts` (optional `ceiling_height_mm`, `cameras[]`, `walk_paths[]`, finish bindings).
- `packages/design/src/plan/dimensions.ts`, `plan/furniture/` (binding and clearance commands), `plan/finishes.ts`, `packages/design/src/solar/` (read only).
- New `apps/web/src/components/plan-studio/tools/TapeMeasure.tsx`, `RunningDimensions.tsx`; `3d/Ceilings.ts`, `3d/DoorLeaves.ts`, `3d/SavedCameras.tsx`, `3d/SunControl.tsx`, `3d/WalkRecorder.ts`.
- Small wiring in `Editor.tsx`, `Canvas2D.tsx`, `View3D.tsx`, `ShortcutSheet.tsx`, `Inspector.tsx`.
- Playwright specs listed in section 10.

## 5. Front end
- 2D toolbar: Measure (tape), Dimensions toggle, Furniture (catalogue tab when bound), Finishes in the room inspector.
- 3D toolbar: Ceilings toggle, Sun slider, Save view, Saved views list, Record path (walk mode).
- States: catalogue unavailable ("Showing simple shapes"), finish not licensed for display (generic finish with a note), clearance warning in words and icon.
- Keyboard: every new action has a shortcut and a menu entry; shortcut sheet updated.
- Screens at 375, 768, 1280 px; Plan Studio phone-width specs (`plan-beginner-phone.spec.ts`, `plan-simple-phone.spec.ts`) stay green.

## 6. Back end and database
- No new table. `PlanScene` additions are optional contract fields (`ceiling_height_mm`, `cameras[]`, `walk_paths[]`, finish bindings); schema stays `plan-2`.
- Existing routes save plan versions; if the server validates scenes, update its zod schema and the scene version header handling (`x-tatva-scene-versions` on the phone client) only if needed, and record.
- Catalogue reads use existing public or member catalogue routes; no new route unless inspection proves one missing (record why).
- Deletion coverage unchanged.

## 7. AI or provider
None in this prompt. Saved cameras feed G-11 `plan_render` later; no AI call is added here.

## 8. Security and privacy
- Catalogue items shown only where `catalogue_source_permissions.allow_display` allows.
- No prices shown (D-EC-0601).
- Plan data stays in the member's plan versions; nothing new is shared.

## 9. Errors and edge cases
Catalogue item without dimensions (cannot be placed; shown greyed with the reason); item larger than the room (placed with a red clearance warning, not refused); ceiling lower than a door head (warning in checks); camera saved inside a wall (moved to the nearest valid point through `resolveWalkStep`); old plan without new fields (defaults apply, no migration); very large plan (running dimensions limited to the visible floor; measure `plan-perf.spec.ts` before and after).

## 10. Tests
- Design: property tests for furniture placement and clearances; dimension generation on fixture plans; sun position against known values from the solar module's own tests. `pnpm --filter @tatva/design test -- dimensions furniture solar`.
- Contracts: `PlanScene` round trip with and without new fields. `pnpm --filter @tatva/contracts test -- plan`.
- Web unit: tape-measure maths, saved camera list. `pnpm --filter @tatva/web test -- plan-studio`.
- Playwright: `apps/web/e2e/plan-measure.spec.ts`, `plan-ceilings.spec.ts`, extended `plan-3d.spec.ts` and `plan-furniture-catalogue.spec.ts`; `plan-perf.spec.ts` re-run and figures recorded. `pnpm --filter @tatva/web e2e -- plan-`.

## 11. Acceptance
Done when:
1. Tape-measure, running dimensions, catalogue furniture placement with clearances, ceilings, door leaves, saved cameras, sun and walk path recording work on web.
2. Existing Plan Studio Playwright projects stay green; perf figures before and after are recorded.
3. Old plans open unchanged.
4. Phone 3D is listed as skipped on F-7.
5. Screenshots of each new tool at 375, 768 and 1280 px.

## 12. Out of scope
Exports (G-23); walkthrough video (G-20); photographic textures; low-poly furniture models without a licensed 3D slot; phone 3D (F-7); AI renders (G-11).

## 13. Stop-and-explain points
- Any `PlanScene` change that is not optional (would need `plan-3`).
- A large refactor of `Editor.tsx` or `Canvas2D.tsx` beyond wiring.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-22 row in `docs/implementation-prompts/00_RUN_ORDER.md` (phone 3D listed as skipped) and TD-35 notes. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
