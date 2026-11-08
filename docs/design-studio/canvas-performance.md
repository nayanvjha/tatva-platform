# Plan canvas performance (DS-027)

Written 8 Nov 2026 by DS-027 (`TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/PHASE-07-2D-EDITOR`). Decisions D-DS-030 to D-DS-037 in `docs/decision-log.md`. Evidence files are in `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-027/`.

## How the canvas is built

`apps/web/src/components/plan-studio/Canvas2D.tsx` is one SVG in three parts (D-DS-031):

| Part | File | Re-renders when |
|---|---|---|
| Backdrop: paper and a grid of two SVG patterns (D-DS-032) | `canvas/StaticLayer.tsx` (`Backdrop`) | the view or grid step changes (pan, zoom) |
| Static layer: underlay, plot, rooms, walls, openings | `canvas/StaticLayer.tsx` (`PlanShapes`, memo) | plan, analysis, units, warnings, selection or underlay change |
| Room labels | `canvas/StaticLayer.tsx` (`RoomLabels`, memo; positions once per analysis) | as above, plus zoom (label size follows zoom) |
| Active layer: selected-wall handles and length, drag previews, wall chain, room box, measure, recognised lines (memo), snap marker | `canvas/ActiveLayer.tsx` | every pointer frame |

Snapping and the door and window wall look-up (`canvas/hit.ts`) keep PS-1's rules and take their candidates from the spatial index (`packages/design/src/plan/spatial.ts`, D-DS-030), built once per analysis. A stale index falls back to a full scan. Pointer moves are queued and handled in order once per animation frame (D-DS-034); the inverse screen matrix is cached until the viewBox, size or page position changes.

## Scripts

| Script | What it measures | How to run |
|---|---|---|
| `apps/web/e2e/plan-perf.spec.ts` | Browser frame times (p50, p95, max, dropped share, long frames, input delay) for pan, zoom, hover with the Wall tool, wall drag and corner drag, at 50, 200 and 400 walls, CPU slowed 4 times through CDP, 3 s each, median of 3 runs | `pnpm --filter @tatva/web build`, then `PLAN_STUDIO_E2E=on PLAN_PERF=1 PLAN_PERF_LABEL=after pnpm --filter @tatva/web exec playwright test --project=plan-perf --workers=1`; writes `test-results/plan-perf/perf-<label>.json` and `.md` |
| `apps/web/e2e/plan-behaviour.spec.ts` | The scripted edit in a browser; writes the plan JSON | `PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 PLAN_BEHAVIOUR_LABEL=before ... --project=plan-behaviour`; set `PLAN_BEHAVIOUR_EXPECT` to compare |
| `apps/web/src/components/plan-studio/canvas/render-cost.perf.tsx` | JavaScript cost per pointer event (handler, render, commit) and React render time, real Editor in jsdom, no throttling | `pnpm --filter @tatva/web exec vitest run --config vitest.perf.config.ts` with `PLAN_COST_LABEL` |
| `canvas/behaviour.test.tsx` | Byte-identical plan JSON against `behaviour.golden.json`, written by the canvas before DS-027 | runs with the web tests |
| `canvas/canvas-render.test.tsx` | Hover and pan do not re-render the static layer; moves are handled once per frame | runs with the web tests |

The perf and behaviour Playwright projects exist only when `PLAN_STUDIO_E2E=on`; the default e2e run ignores both files. The test plans open through `/studio/plan?fixture=grid-400` (also `grid-50`, `grid-200`, `blank`) in local, development and test builds only (D-DS-033).

## Targets

Proposed by the prompt: 400 walls with the CPU slowed 4 times, p95 frame time at or under 16.7 ms while hovering and at or under 33 ms while dragging and panning; 200 walls, at or under 16.7 ms in every scenario; nothing slower than before at 50 walls. **Not yet measured in a browser** (D-DS-036): run `plan-perf.spec.ts` on commit `759ef0e` (before, no canvas change) and on the branch tip (after).

## Before and after (jsdom proxy, not frame times)

Render cost per pointer event, p95 in ms, median of 3 runs of 60 events, measured 8 Nov 2026 on the development laptop (Apple M1, Node 22.22.0) while other work was running, so the numbers are noisy. Files: `render-cost-before.json`, `render-cost-after.json`.

| Walls | Scenario | Before | After |
|---|---|---|---|
| 50 | hover, Wall tool | 109.0 | 149.2 |
| 50 | pan | 43.0 | 31.6 |
| 50 | zoom | 70.7 | 20.0 |
| 50 | drag wall | 36.7 | 8.2 |
| 50 | drag corner | 49.5 | 6.6 |
| 200 | hover, Wall tool | 320.7 | 78.8 |
| 200 | pan | 1,705.3 | 8.4 |
| 200 | zoom | 436.2 | 6.5 |
| 200 | drag wall | 313.6 | 5.2 |
| 200 | drag corner | 301.6 | 13.8 |
| 400 | hover, Wall tool | 698.9 | 183.8 |
| 400 | pan | 654.1 | 12.3 |
| 400 | zoom | 547.2 | 23.0 |
| 400 | drag wall | 536.0 | 17.6 |
| 400 | drag corner | 359.0 | 13.8 |

The 50-wall hover p95 is within the run-to-run spread (before 103 to 175, after 92 to 225; it is the first scenario of each run, so it also carries warm-up); its p50 fell from 59.9 to 38.5. Hover stays the costliest scenario because the live length hint re-renders the editor shell on every frame (D-DS-037).

## Selecting and moving (DS-028)

Decisions D-DS-038 to D-DS-044. Engine: `packages/design/src/plan/selection.ts` (the selection set and command builders), `manipulate.ts` (`move_elements`, `rotate_elements`, `duplicate_elements`, `move_room`), `guides.ts` (alignment guides). The selection is editor state, never saved in the plan.

| To do this | Mouse | Keyboard or panel |
|---|---|---|
| Select one item | Click a wall, door, window or room | Pick a finding in Checks (selects every element it names) |
| Add or remove an item | Shift-click (or Cmd or Ctrl-click) | |
| Select an area | Drag across empty canvas: left to right picks what is wholly inside, right to left what it touches; Shift adds | |
| Clear | Click empty canvas | Esc (pressed again: back to the Select tool) |
| Move a set | Drag any selected item (two or more selected) | Arrow keys by the grid step, Shift plus arrow by ten steps; a held key is one undo step |
| Move a room | Select the room, then drag inside it (rectangular rooms; neighbours give or take) | Arrow keys with the room selected; Stretch a side in the inspector |
| Move one wall | Drag it (square to itself, as before) | Arrow keys; Length in the inspector |
| Move a corner | Drag a round handle of the selected wall (24 px target) | Length in the inspector |
| Rotate | | `[` left, `]` right; Rotate left and Rotate right in the inspector (quarter turns) |
| Duplicate | | Ctrl or Cmd plus D; Duplicate in the inspector (lands to the right) |
| Delete | | Delete or Backspace; Delete all in the inspector |
| Pan | Space plus drag, middle button, or the Pan tool (H) | |
| Snapping and guides off | Hold Alt while dragging | Snap checkbox in the bottom bar |
| Undo any of these | | Ctrl or Cmd plus Z (each is one step) |

While a move is dragged, the canvas checks the draft plan and shows what the move would break in the hud, and beside a room it would cut off from the entrance. The check runs every frame while it is quick (8 ms or less) and on a 120 ms pause otherwise (D-DS-042). With "Undo moves that cut off a room" ticked in the plan panel (stored on the device), such a move is undone on release with the reason.

Refusals come from the engine and leave the plan unchanged, with the message in the toast: a wall under 100 mm, walls that would cross, a room turned inside out, a straight wall bent by a room drag, an opening that would no longer fit, and duplicates past the 400-wall floor limit.

Scripts: `src/components/plan-studio/canvas/selection.test.tsx` runs every gesture through the real editor in jsdom and checks each plan against the engine's result; `e2e/plan-behaviour.spec.ts` has the same steps for a browser (`PLAN_BEHAVIOUR=1`). The DS-027 behaviour script (`canvas/behaviour.test.tsx`) still gives byte-identical plan JSON.

### Drag cost with a selection (DS-028)

The render-cost script gained two scenarios, `drag_group` (two walls selected, one dragged) and `drag_room` (a selected room dragged sideways), and `PLAN_COST_SIZES` and `PLAN_COST_SCENARIOS` to run a subset. Measured 8 Nov 2026 on the development M1 (Node 22, jsdom) while another worktree's full check was running, so noisy; 400 walls, p95 per pointer event in ms, median of 3 runs (raw runs in brackets):

| Scenario | DS-027 after | DS-028 |
|---|---|---|
| drag wall | 17.6 | 8.96 (8.96, 19.78, 6.22) |
| drag corner | 13.8 | 6.55 (12.70, 6.14, 6.55) |
| drag a two-wall set | not measured | 14.31 (11.62, 21.83, 14.31) |
| drag a room | not measured | 18.26 (28.01, 18.26, 10.50) |

The first live check of a drag runs on the next frame; at 400 walls it takes far over the 8 ms budget, so the rest of that drag checks on a 120 ms pause (D-DS-042). That first check falls inside the script's 10 warm-up events, so it is not in these numbers.

## Dimensions, notes, layers and shortcuts (DS-029)

Decisions D-DS-080 to D-DS-088. Engine: `packages/design/src/plan/dimensions.ts` (dimension and note commands, `dimensionGeom`, `carryAttachedNotes`, `roomSizeLines`) and `layers.ts` (`set_layer`, `hitLayers`, lock enforcement in `applyPlanCommand`). Web: `canvas/AnnotationLayer.tsx` draws dimensions, notes and room sizes in the static layer (no re-render on pointer moves); `LayersPanel.tsx`, `NoteField.tsx`, `ContextMenu.tsx`, `ShortcutSheet.tsx`, `shortcuts.ts`. Everything is stored in DS-006's `plan-2` fields (`dimensions`, `annotations`, `layers`); nothing was added to the model.

| To do this | How |
|---|---|
| Measure | M, click two points: length in mm and feet and inches, and the angle from horizontal. Shift-click adds points and shows a running total. Nothing changes until "Keep as dimension" (one undo step). |
| Add a dimension | L, click two points (they snap to corners, wall faces, centre lines or the grid), then a third to place the line. Ends on corners follow them; ends elsewhere are dashed ("not attached"). |
| Chain dimensions | Hold Shift on the placing click; each next click adds a dimension on the same line. Esc ends. |
| Move a dimension line | Select tool: drag the line, or type its distance and press Other side in the inspector. |
| Show room sizes | Plan panel: "Show the width and depth of every room"; room panel: per room. Kept on this device (D-DS-085). |
| Add a note | T, click; on a room or wall it is attached and moves with it. Type, Enter saves, Esc cancels. Size and turn in the field or the inspector. |
| Edit or move a note | Double-click to edit; drag to move; Detach and Delete in the inspector. |
| Show, hide, lock layers | The Layers tab: Shown or Hidden, Locked or Unlocked for each of the eight layers; each is one undo step and saved with the plan. |
| Context menu | Right-click, or Shift+F10 or the Menu key on the selection; arrow keys, Home, End, Enter, Esc. |
| All shortcuts | ? or the Shortcuts button in the top bar. |

Exports (PDF, DXF, PNG, SVG) do not draw dimensions or notes yet (D-DS-087, follow-up DS-062 and DS-063). Tests: `dimensions.test.ts` and `layers.test.ts` (engine), `canvas/annotate.test.tsx` (each tool through the real editor in jsdom, save and reload), `shortcuts.test.ts`, `plan-studio.test.tsx`, `apps/api/test/plans.e2e.test.ts` case 15, and the browser steps in `e2e/plan-behaviour.spec.ts` (DS-029 block). The DS-027 behaviour script still gives byte-identical plan JSON.

## Accessibility and touch (DS-030)

The audit, walk scripts and evidence are in `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-030/` (`audit.md`, `walk-voiceover.md`, `walk-tablet.md`). Decisions D-DS-090 to D-DS-097.

**Keyboard on the plan (D-DS-090).** Tab reaches the canvas once (or use the "Skip to the plan" link). J or Down/Right moves a dashed focus ring to the next room, wall or door; K or Up/Left to the previous (arrows only while nothing is selected; with a selection they nudge, as in DS-028). Alt and an arrow moves to the nearest element that way. Enter or Space selects; Shift and Enter adds or removes. Shift+F10 opens the menu. With the Wall or Room box tool, arrows move a keyboard cursor on the grid step (Shift for ten) and Enter places a corner. Code: `a11y/order.ts`, `Canvas2D.tsx` (`onKeyDown`).

**Names and announcements (D-DS-092).** Rooms, walls and openings carry `role="graphics-symbol"` and names from `a11y/names.ts`; the canvas points `aria-activedescendant` at the focused one. `a11y/announce.ts` and `a11y/LiveRegions.tsx` give one polite region (changes, described by `a11y/describe.ts`, debounced 250 ms) and one assertive region (errors only).

**Plan as a list (D-DS-093).** `PlanOutline.tsx` and `a11y/outline.ts`: the "Plan list" tab, opened by "Plan as a list" in the top bar or the second skip link.

**Single-key shortcuts (D-DS-091).** The shortcut sheet has a switch, on by default, kept on the device; off, letters and symbols do nothing (WCAG 2.2 SC 2.1.4).

**Touch (D-DS-095).** `touch.ts` holds the maths; `Canvas2D.tsx` tracks fingers by `pointerId`. Two fingers pinch and pan; tap tools act on lift; long press 500 ms (8 px slop) opens the menu; a double tap ends a wall chain. Single-pointer alternatives: Zoom in, Zoom out, Fit, the Pan tool. `touch-action: none` is on the canvas only.

**Reduce motion (D-DS-096).** `@media (prefers-reduced-motion: reduce)` at the end of `studio.module.css`; `View3D.tsx` reads `a11y/motion.ts` and steps the walkthrough.

**Tests.** jsdom: `a11y/keyboard.test.tsx` (keyboard-only script and axe-core 4.13.0, MPL-2.0, D-DS-094), `a11y/outline.test.tsx`, `a11y/units.test.tsx`, `a11y/motion.test.ts`, `canvas/touch.test.tsx`, plus outline cases in `plan-studio.test.tsx`. Browser (not in the default run):

```
PLAN_STUDIO_E2E=on PLAN_A11Y=1 pnpm --filter @tatva/web exec playwright test --project=plan-a11y
PLAN_STUDIO_E2E=on PLAN_TOUCH=1 pnpm --filter @tatva/web exec playwright test --project=plan-touch
```
