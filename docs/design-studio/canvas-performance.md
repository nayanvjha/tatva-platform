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
