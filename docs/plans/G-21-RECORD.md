# G-21 record: floor plans from drawings

Branch `claude/track-g-21-floorplan`, cut from GitHub `main` `3aeb2616` on 26 Nov 2026, in the single Track G session. Seed 083 (`features.plan_input` off, `plans.input`), contracts 0.153.0, no migration. G-18 to G-20 were skipped by the founder ("skip video for now"), so G-21 took the next free numbers.

## 1. Inspect-first answers

- **Confidence is already in the plan.** `Provenance` (`source`, `confidence`, `uncertainty_mm`, `note`) is on every wall length, opening and room, and the wall finder already places walls as `extracted` with a confidence. A reading uses those fields, so `PlanScene` stays `plan-2`, with no new field and no upgrader. The prompt's `import` and `ai_suggested` sources map onto the existing `extracted` and `ai_estimate`.
- **Correction already exists.** `confirm_extracted` ("Mark as correct") and the SI-003 confirm gate (`captureRequirements`, `isConfirmedForScoring`) keep measurements, BOQ and Vastu hidden until the plan is confirmed. G-21 feeds them; it does not fork them.
- **The drawing stays in the browser.** Plan Studio's upload has never sent the file anywhere (spec section 3.2). That stays true here.

## 2. What was built

- **DXF reader** (`packages/design/src/dxf/read.ts`, browser-safe, no dependency).
  - Reads model space only: LINE, LWPOLYLINE, POLYLINE with VERTEX, ARC (as straight pieces), INSERT (blocks expanded with move, scale and turn, at most 4 deep), TEXT and MTEXT (room words only), and DIMENSION (counted, numbers never read).
  - Units come from `$INSUNITS`, or Tatva's own "Units: millimetres" note. With neither, the person sets the scale.
  - Walls come from parallel line pairs (`pairWalls`). Pieces cut at an opening are joined, and the gap becomes a door (a swing drawn in it), a window (lines along it) or an opening.
  - Door and window blocks are matched by name or layer.
  - DS-062 layer names are used first, then common ones (`A-WALL`, `DOOR`, `WINDOW`).
  - Caps: 10 MiB, 50,000 entities, block depth 4. Binary DXF is refused with a reason.
- **PDF lines** (`packages/design/src/plan/pdf-vector.ts`). Walls are read from the page's drawn lines, through pdf.js 5 `getOperatorList`, with the transform stack, before the picture is read.
  - Without a scale the result is at most "Check this".
  - Page words are room-name hints only, never sizes.
  - A multi-page PDF asks which page is the plan (up to 50 pages).
- **Sketch mode** (`detectSketchWalls`). For a photo of a hand sketch: lighter and thinner lines are accepted, and confidence is multiplied by 0.7.
- **Bands** (`confidenceBand`). Confidence maps to "Read clearly", "Check this" and "Not sure" by the `plans.input` cut-offs (0.8 and 0.5, estimates to be calibrated).
  - On the canvas: colour plus line style (solid, dashed, dotted), so the band reads without colour.
  - In the review panel: the words, never a number. The old percent slider is replaced by a three-choice "Show" list while the switch is on.
- **Review** (`FoundReview` in the editor). The counts per band, "Check these first" (least sure first, each can be dropped), the precision label, then "Add these walls".
- **Placing a reading** (`applyPlanReading`). Walls go in as `extracted` with their confidence, and openings go on their walls. A room the walls close takes its name and type from a room word written inside it.
- **Upload** (`upload.ts`, `PlanStudioApp.tsx`). With the switch on, a DXF opens with its walls and doors placed. A DWG answers "DWG: not available yet. Save as DXF or PDF from your drawing program."
- **Switch.** `plan_input` (web variable `PLAN_INPUT`; on in local and staging, off in production). Off leaves Plan Studio exactly as before.

## 3. Tests

- Design: `src/dxf/read.test.ts` has 8 tests, including two golden round trips through Plan Studio's own DXF writer. A rectangle reads back as 4 walls with the right thickness. A generated home reads back with walls joined across door cuts, its doors placed, rooms named and the footprint within a wall thickness. The other tests cover `$INSUNITS`, door blocks, rotated and scaled blocks, warnings, and the caps.
- Design: `src/plan/pdf-vector.test.ts` has 5 tests: operator walking, clips skipped, a room with a door gap, no wall lines, and sketch mode.
- Design suite: 2,564 passed.
- Web: `plan-input.test.ts` has 4 tests: sniffing, DXF on and off, DWG, an empty DXF, and the flag defaults.

## 4. Not done (gaps)

- **AI room suggestions** (`plan_read`, task 7). Not built: it needs a new capability, a prompt and consent wording, and the Anthropic staging key expires on 20 Dec 2026. A reading is deterministic only today.
- **Server copy of the drawing** (tasks 8, 9 and 11: `plan_source` purpose, `home_plans.source_file_id`, `/plans/imports` routes, project asset). Not built. The drawing stays in the browser, as Plan Studio always has. Storing member drawings on the server is a privacy change better made together with account plans.
- **DWG** (D-AE-07): refused with the message; no vendor.
- **Rotated drawings: built (gap close-out, 26 Nov 2026) for DXF.** A DXF reading now stops at a rotate step in the upload review before it is placed. `dominantWallAngle` in `reading.ts` finds the main walls' lean (walls weighted by length, taken over a quarter turn), "Straighten" turns the reading square to the sheet (`straightenReading`), and "Turn left 90 degrees" and "Turn right 90 degrees" are exact quarter turns (`rotateReading`); openings keep their places as distances along their walls. UI: `ReadingTurnStep.tsx` in `UploadStart`. Tests: `packages/design/src/plan/reading-rotate.test.ts`, `apps/web/src/components/plan-studio/reading-turn.test.tsx`. Still not done: PDF line and image readings have no rotate step, because their walls sit on the page picture and the underlay has no rotation field, so turning the walls alone would misalign them.
- **Not handled yet:** several floors on one page, and dimension text that contradicts the scale.
- **Calibration and evidence:** the band cut-offs are not calibrated, there is no Playwright run, and there are no screenshots at 375, 768 and 1280 px.
