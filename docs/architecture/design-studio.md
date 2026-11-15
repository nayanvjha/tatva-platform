# AI Design Studio architecture

Written 7 Nov 2026 by DS-004 (`TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS`), checked against `main` at `28059dd` (PS-1 merged by DS-002 in `6c037a7`, DS-002-A fixes in `28059dd`). Every claim names the file that proves it. Anything not built yet is marked with the DS prompt that adds it. Decisions are D-DS rows in `docs/decision-log.md`; the six architecture decisions are ADRs 0003 to 0008 in `docs/adr/`.

## 2.1 Names

| Name | Means | Code names |
|---|---|---|
| **AI Design Studio**, **Plan Studio** | The whole-home plan product | `plan-studio` (web components), `/studio/plan` (web), `plans` (API module and routes), `plan_*` (settings and events), `home_plans` (tables) |
| **Room designer** | The single-room product on the phone | `design` (API module `apps/api/src/modules/design`), `apps/mobile/src/app/design`, `DesignScene` |
| **Studio** (alone) | Track C's community ideas Studio | `studio` (API module `apps/api/src/modules/studio`, contracts `studio.ts`), console `/studio`, `studio_*` events, `features.studio_web` |

Rule for new code (D-DS-005): use the full names in file, route, setting and event names (`plan-studio`, `plans`, `plan_*`, `home_*`). Never add a bare `studio` name for Plan Studio work. Existing names are not renamed.

## 2.2 Parts

```text
Browser, public host (apps/web)                       Phone app (apps/mobile)
  /studio/plan page (exists, PLAN_STUDIO=on, noindex)   room designer (exists)
  plan-studio editor (exists): 2D SVG, Three.js 3D,     plan viewer (DS-040)
  brief wizard, upload, wall finder, exports
  browser-storage drafts (exists; account saves DS-010)
        |  web member session (DS-008)                    |  bearer session (exists)
        v                                                 v
API (apps/api, NestJS) /api/v1
  plans (exists) | design, rooms (exists) | ai gateway (exists, fake adapters)
  home-projects (DS-009) | catalogue (DS-032) | reviews (DS-054)
  shares (DS-059) | comments (DS-060) | estimates (DS-058)
        |                    |                           |
        v                    v                           v
PostgreSQL 16          Object storage                Worker (apps/worker, BullMQ)
home_plans,            files (exists, other          board export PDF (exists),
home_plan_versions     products); plan sources       deletion (exists, covers
(exist, 0039)          (DS-012), renders (DS-048)    home_plans); recognition,
                                                     renders, sheets (DS-023+)
        ^
        |  pure functions: the same code in browser, API and worker
packages/design (exists)   packages/contracts (exists)   packages/ai (exists, fake only)
```

## 2.3 Packages and boundaries

| Module | Owns | Must not | Proof today |
|---|---|---|---|
| `packages/contracts` (`src/plan.ts`) | Plan shapes `plan-2` (current) and `plan-1` (read only, DS-006), `PlanLimits`, API bodies | Hold logic beyond parsing | `packages/contracts/src/plan.ts` |
| `packages/design/src/plan` | Geometry, rooms from walls, commands, checks, ladder, generator, grammars, SVG, DXF, 3D boxes, wall finder | Read storage, the network, the clock or unseeded randomness | `packages/design/package.json` ("no framework, no I/O"); ADR 0003 |
| `apps/api/src/modules/plans` | Ownership, the switch, versions, re-running checks on every write | Trust client reviews, status or `site_verified` | `plans.service.ts` (`prepare`) |
| `home-projects` (DS-009), `catalogue` (DS-032), `reviews` (DS-054), `shares` (DS-059), `estimates` (DS-058) | Their own records, under the same rules as `plans` | Write another module's trust fields | not built |
| `packages/ai` | Adapters (fake only), registry, guards, licence gate, PII strip | Hand unparsed output to the engine | `packages/ai/src/registry.ts`, `fake*.ts`, `licence.ts`, `pii.ts` |
| `apps/worker` | Long jobs and their progress | Write reviews or approvals | `apps/worker/src/jobs/board-export.ts`, `jobs/deletion.ts` |
| `apps/web/src/components/plan-studio` | Editing, local drafts, display of the server's status | Decide the final status (display only once saves reach the API) | `Editor.tsx`, `Canvas2D.tsx`, `Inspector.tsx` |
| Phone app (`apps/mobile`) | Room designer; plan viewer later (DS-040) | Edit whole-home plans before DS-041 | `apps/mobile/src/app/design` |

## 2.4 Data flow of a save (as built)

1. The editor keeps the plan in this browser (D-PS-16): since BF-080 in IndexedDB (database `tatva-plans`), with the old localStorage store as the fallback (section 2.7u). **It does not call the API yet**; DS-010 wires it.
2. `PUT /api/v1/plans/:id` with `{ base_version, scene }` (body up to 2.2 MB, D-DS-002, `apps/api/src/common/http/body.ts`).
3. `ZodPipe(SavePlan)` in `plans.controller.ts`; access `realm: 'app'`, session; rate limit `L-PLAN`.
4. `PlansService.save`: the switch (`features.plan_studio`), `owned(..., lock = true)` takes `FOR UPDATE` on the plan, compares `current_version` with `base_version` (409 `DESIGN_VERSION_CONFLICT`), checks `limits.plans.versions_per_plan`.
5. `PlansService.prepare`: `upgradePlan` (a `plan-1` body becomes `plan-2`, DS-006), keeps the stored reviews (client reviews are dropped), `normalisePlanProvenance`, `PlanScene.parse`, `validatePlan`, `statusLadder`, `currentStatus`.
6. Insert into `home_plan_versions` and bump `home_plans.current_version`.
7. The response carries the server's findings, ladder and status.

## 2.5 Trust model

| Trust field | Who may write it | Enforced today by | Flow added by |
|---|---|---|---|
| Reviews (`professionally_reviewed`, `site_verified`, `execution_approved`) | Named, authorised people through their own endpoints | `PlansService.prepare` drops client reviews and keeps stored ones (D-PS-22) | DS-054 (reviews), DS-055 (site verification) |
| `site_verified` provenance | Only with a site-verification review on that version | `normalisePlanProvenance` downgrades it to `sensor` otherwise (`packages/design/src/plan/model.ts`) | DS-055 |
| Execution approval | A named approver | Not yet enforced beyond the ladder needing a stored review; prompt DS-054 | DS-054 |
| Status ladder | Computed, never typed (D-PS-06) | `statusLadder` and `currentStatus` on every write (`validate.ts`, `plans.service.ts`) | exists |
| Unscaled lengths | Stay `ai_estimate` until the scale is set (D-DS-001) | `tracedSource`, `confirm_extracted`, `calibrate_underlay` (`packages/design/src/plan`) | exists |
| `plan-2` trust fields: level elevations and heights, columns, stairs, voids (as lengths), furniture size `site_verified`, north `site_verified` | Only with a site-verification review on that version | `normalisePlanProvenance` downgrades lengths to `sensor` and furniture sizes and north to `user` (DS-006) | DS-055 |

## 2.6 AI path

1. A capability endpoint calls the gateway (`apps/api/src/modules/ai/gateway.service.ts`). Its order, as built: the global AI flag, the capability switch (`ai.capabilities.*`), the kill switch and paused list, a route with an enabled adapter (`ai.routes`, `ai.providers`), consent; then in `createRun`: the licence and no-training rule (TC-15), input files, dedupe replay, one active run, quota (`ai.limits`), the monthly envelope; then PII strip and the queue.
2. The worker runs the adapter (`apps/worker/src/ai/run.ts`) from `packages/ai` (fake adapters only: `fake.ts`, `fake-assistant.ts`, `fake-pro.ts`).
3. Output is parsed by a contracts schema (`packages/ai/src/validate.ts`) before use.
4. Only parsed output may become a brief or engine commands, which the engine validates like any edit.

No model output reaches `@tatva/design` unparsed. **Studio AI capabilities (DS-042, D-DS-200 to D-DS-209):** `plan_brief`, `plan_edit` and `plan_explain` run inline through `PlanAiService` (`apps/api/src/modules/plans/plan-ai.service.ts`), with the same preflight, PII strip, dedupe, quota, envelope and hook as every run; `plan_render` runs through J-30 as `editImage`. Each is on the fake adapter in region `local`, switched off in every seed (seed 034), with an estimate limit; `GET /api/v1/plans/ai/status` reports each with its reason. Output shapes are in `packages/contracts/src/plan-ai.ts`. No screen calls them yet. MVP-D-003 (zero user-facing AI in the MVP) keeps every Studio capability off for members; OD-02, OD-03 and OD-08 are open, so no real provider is chosen. Plan Studio's words today are fixed grammars, not a model (D-PS-14).

## 2.7 Limits (as built)

| Limit | Value | Where |
|---|---|---|
| Walls, nodes, openings, rooms per level | 400, 800, 200, 100 | `PlanLevelLimits`, `packages/contracts/src/plan.ts` |
| Per plan (`plan-2`, D-DS-018) | levels 6, nodes 2,400, walls 1,200, openings 600, rooms 300, columns 300, stairs 12, voids 24, furniture 600, annotations 300, dimensions 600, layers 32 | `PlanLimits`, same file |
| Scene size in a version | 2 MB (`pg_column_size`) | `home_plan_versions_scene_ck`, `packages/db/migrations/0039_home_plans.sql` |
| JSON body, plan writes | 2,200,000 bytes | `PLAN_JSON_BODY_LIMIT_BYTES`, `apps/api/src/common/http/body.ts` (D-DS-002) |
| JSON body, every other route | 64 KB | `JSON_BODY_LIMIT_BYTES`, same file |
| Plans per member, versions per plan | 20, 500 | `limits.plans`, `packages/db/seeds/031_plan_studio_settings.sql` |
| Plan writes | 60 a minute (`L-PLAN`, setting `design_write_per_min`) | `apps/api/src/modules/plans/plans.controller.ts` |

The 64 KB against 2 MB gap that DS-001 measured is closed for the two plan write routes by DS-002-A. DS-006 measured a `plan-2` at every per-plan limit at 985,460 bytes and kept the 2,200,000-byte limit (D-DS-019).

## 2.7a The plan document `plan-2` (DS-006)

Every reader parses `PlanSceneAny` and calls `upgradePlan`; every writer writes `plan-2`. Stored `plan-1` rows are never rewritten (D-DS-021). U is what `upgradePlan` writes.

| Field | `plan-1` | `plan-2` | U |
|---|---|---|---|
| `schema` | `'plan-1'` | `'plan-2'` | `'plan-2'` |
| `units`, `name`, `facing`, `wall_height`, `brief`, `origin`, `style`, `reviews` | as PS-1 | unchanged (`wall_height` is the default for levels without their own) | copied |
| `display_units` | absent | `metric`, `imperial` or `both` | `both` |
| `plot` | `{ width, depth }` or null | adds `outline` (3 to 64 points or null), `road_sides` (sheet sides), `rule_set_id` | `null`, `[]`, `null` |
| `north` | absent | `{ bearing_deg, source: user, drawing or site_verified, note }` or null | `null` (derived from `facing` when read, D-DS-015) |
| `levels` | absent | 1 to 6 `PlanLevel { id, name, order, elevation, wall_height, slab_mm, underlay }` | one: `l1`, Ground floor, order 0, elevation 0 (D-DS-016) |
| `nodes` | `{ id, x_mm, y_mm }` | adds `level_id` | the one level |
| `walls` | kind `exterior` or `interior` | adds kinds `partition`, `glass`; both nodes on one level | copied |
| `openings` | as PS-1 | unchanged; level is the wall's | copied |
| `rooms` | `{ id, name, type, anchor }` | adds `level_id`, `finishes` (floor, wall, ceiling material ids or null) | the one level, `null` |
| `columns`, `stairs`, `voids`, `furniture`, `annotations`, `dimensions` | absent | shapes only; tools come with DS-014, DS-015, DS-029, DS-035 | `[]` |
| `layers` | absent | system layers (each key once) and user layers | the eight system layers, visible, unlocked |
| `underlay` | top level | moved to `levels[].underlay`, with optional `source_id`, `page` | moved to the one level |

`downgradePlan` gives back the exact `plan-1` for any plan that uses none of the new parts (used in tests only). Engine functions take a level id and default to the lowest level; `validatePlan` runs per level in `order` and adds `PL-NORTH-01` (info) on a north and facing disagreement.

## 2.7b Geometry: angles, polygons and tolerances (DS-013)

Walls may run at any angle. Rooms are still derived from walls (D-PS-04); the engine code is `packages/design/src/plan/{robust,analyse,polygon,snap}.ts`.

- **Tolerance model (D-DS-100).** One distance, `SNAP_TOLERANCE_MM` = 2 mm, decides topology: two points closer than it are one corner, an end that close to another wall touches it (a T-junction or a gap that closes), and two walls whose ends all lie that close to each other's line are collinear (an overlap, `PL-GEO-02`, when they share more than 2 mm). `classifySegments` returns `none`, `point`, `touch` or `overlap` for a pair. PS-1's angle test on unit directions (`1e-6`) is gone, so near-parallel walls 1 mm apart over 5 m are one wall line, and walls meeting at under 5 degrees still cross cleanly. A wall shorter than 2 mm vanishes into its corner.
- **Vertex merging (D-DS-101).** Corners merge in a hash grid (`VertexIndex`): a point joins the nearest corner within 2 mm, else starts one, and the first point inserted is the corner's position. Walls are read in natural id order (`w2` before `w10`), so shuffling the walls or nodes arrays never changes the analysis. PS-1 matched corners by whole-millimetre string keys, which split points 0.4 mm apart either side of a half millimetre.
- **Holes (D-DS-104).** A connected group of walls standing free inside a room (a wardrobe box, a shaft) is a hole of the smallest face around it: `PlanFace.holes` and `RoomGeom.holes` hold the outlines, `area_mm2` is less the hole areas, and the island's own loops are rooms in their own right. The island's outer walls face the container, so a door in them joins the two rooms. Perimeter and the approximate net area include the hole walls.
- **Least width (D-DS-102).** `least_width_mm` is the room's least caliper width (rotating calipers on its convex hull) less the thickest bounding wall: exact for convex rooms at any angle. `least_width_exact` is false for a non-convex room or one with holes, and room-minimum findings then say the width was "measured across the narrowest direction" and to "check the narrow parts".
- **Rectangles (D-DS-103).** `rectangle` means four corners each within 0.5 degrees of square, at any orientation; `orthogonal` means every corner is 90 or 270 degrees. `simplify` drops a corner within 1 mm of the chord between its neighbours (PS-1 used an absolute 1 mm² area). Code that works along the sheet axes (the room drag, automatic room sizes) checks `isAxisRectangle`.
- **Angle convention (D-DS-105).** Degrees anticlockwise on screen from the sheet's left-to-right line (+x). The plan's y axis points down the sheet, so 90 degrees points up the sheet. A wall's angle is the direction from its node a to its node b.
- **Polygon commands (D-DS-106).** `move_room_edge` moves the side on a wall along its outward normal; its corners slide along the neighbouring side lines and the rest of the side line moves with it. `offset_room` moves every side at once. `set_wall_angle` turns a wall about a kept node, keeping its length and provenance. Refusals are plain sentences (a neighbour within 1 degree of parallel, a corner that is a crossing, a fold, a wall under 100 mm, a room under 600 mm across). A wall whose two ends moved by the same amount keeps its source; any other wall with a moved end becomes `user` (or stays an estimate on an unscaled image, DS-002-A).
- **Snap order (D-DS-107).** `snapPlanPoint`: an existing corner; where the drawing line meets a wall; a point on a wall at any angle; parallel or square to a wall within 3 degrees (labelled "parallel to wall w3"); the angle step (15, 45 or 90 degrees, or off; 45 by default, PS-1's); the grid for a first corner. Lengths along a snapped line are whole grid steps; Alt turns snapping off. While drawing, typed Length and Angle fields place the next corner exactly.
- **Limits and timing.** Every loop is bounded (the face tracer by twice the piece count). Machine-specific medians on the development laptop (Apple M1, Node 22.22.0, other work running): `analysePlan` plus `validatePlan` on a 100-wall plan with 40 angled walls 3.8 ms (budget 16 ms); on a 400-wall level 37 ms; on a 1,200-wall plan over three levels 113 ms; `analysePlan` alone on 400 walls all crossing each other (about 79,000 faces) 645 ms (section 11 ceiling one second).

## 2.7c Geometry robustness suite (DS-016)

Seeded random plans and hand-made plans thrown at the engine, in `packages/design/src/plan/robustness/` (test code only; excluded from the package build, so nothing in it reaches `dist` or an app). The property library is fast-check 4.10.2, MIT (D-DS-120).

- **Properties.** `analyse.property.test.ts` (3.1 to 3.7): the analysis is deterministic; the same with the walls, nodes, openings and rooms arrays shuffled; the same areas and room counts after an integer move and a quarter turn; every bounded face has a positive area and each connected wall group's faces add up to its outline; vertices minus edges plus bounded faces equals the number of connected groups (Euler); every live wall piece names two faces; no room outline crosses itself. Grids and perturbed polygons are also checked against their exact areas. `commands.property.test.ts` (4.1 to 4.6): command then undo gives back the plan; a command returns a plan the contract accepts or throws `PlanCommandError`, nothing else; a refused command changes nothing; `set_wall_source` to `site_verified` always throws; no duplicate ids; history keeps exactly 100 steps. `validate.property.test.ts` (5.1 to 5.6 and server parity): the checks never throw, every rule id is known (read from `validate.ts`, `rules.ts`, `india.ts`), every regulation finding has a source, Vastu findings need Vastu on and a facing, the ladder steps chain, `execution_approved` needs its review, and after `normalisePlanProvenance` no site-verified value survives without a review. The random plans are grids, perturbed polygons, angled wall sets with snapped ends, near-degenerate sets (ends 0 to 3 mm from walls, near-parallel pairs, stars) and openings; command sequences are 10 to 50 commands from the whole `PlanCommand` union.
- **Runs (D-DS-121).** Fixed seeds and run counts, so the default run never changes: 100 runs per analysis and check property, 50 per command sequence property. The whole folder took 13.8, 11.1 and 8.3 s in three runs on the development laptop (budget 15 s). To hunt locally: `pnpm --filter @tatva/design test:fuzz` (2,000 runs), or set `PLAN_FUZZ_RUNS=<n>` and `PLAN_FUZZ_SEED=<n>` on `npx vitest run src/plan/robustness`. Never set them in `pnpm check`. A failure prints the seed, the shrunk plan as JSON and the broken rule in a sentence.
- **Corpus.** `corpus/fixtures/` holds one fixture per file (78: rectangles, L, U and T plans, courtyards, islands, T-junctions, 30, 45, 60 and odd angles, triangles and trapezoids, near-parallel walls, tolerance edges, overlaps, open rooms, doors that do not fit, unreachable rooms, plot overflow, the 12 PS-1 generator variants frozen as JSON, one plan at each per-level limit, Vastu on and off, and `bug-NN` regressions). `corpus.test.ts` checks each against its exact closed-room count, face count, room areas (to 1 mm²) and finding ids, plus the analysis invariants. To add one: copy a fixture file, give it a new `id` and a `category` from `CORPUS_CATEGORIES`, build the plan with `buildPlan` (wall segments, room pins, openings), work out the expected areas by hand (the shoelace area of whole-millimetre corners), add its import to `corpus/index.ts`, and run `npx vitest run src/plan/robustness/corpus.test.ts`. A counterexample a property finds becomes a fixture named `bug-NN-<slug>` with the fixed result.
- **Known bugs (D-DS-123).** DS-016 ran beside DS-014, which owns the engine files, so the bugs it found are listed in `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-016/bugs-for-DS-014.md` (BUG-01 to BUG-06) instead of fixed. Their tests run through `itKnownBug` (`known-bugs.ts`) as Vitest `it.fails`: they pass while the bug stands and fail once it is fixed, so the fixer switches them back to `it`. `pnpm --filter @tatva/design test:known-bugs` runs them as plain tests to show the failures.
- **Timing (D-DS-122).** `limits.perf.test.ts`: a plan at the plan-wide limits (three levels, each at the per-level limits of 400 walls, 800 nodes, 200 openings and 100 rooms), analysis plus checks, median of 10 under 300 ms (1.5 times the highest of three measured medians, 199 ms; machine-specific); 100 walls under the PS-1 spec's 16 ms (measured about 3 ms); 400 walls all crossing each other analysed in under one second (best of 3; measured 460 to 650 ms).

## 2.7d Wall faces and joins (DS-014)

Walls are drawn and measured as solid shapes. Code: `packages/design/src/plan/{faces,offset,areas,columns}.ts`.

- **Faces (D-DS-110).** `wallFaces` turns every wall piece of the analysis (dangling pieces included) into a polygon whose long sides are the faces, half the thickness either side of the centre line. At each vertex the pieces are sorted by angle: two pieces in a straight line end square (a square step when the thicknesses differ); three pieces with two in a line make a T (the through wall stays whole, the stem stops at its face); any other vertex is a fan where each sector closes at its own face-line intersection (different thicknesses meet at that intersection, never an average); a free end is a square cap at the node, with no half-thickness extension. On the outside of a corner a mitre point further than three times the thicker wall from the vertex becomes a bevel (`MITRE_LIMIT_FACTOR`, a Tatva assumption). Face polygons never overlap by 1 mm² in the tests, and together they cover every centre line.
- **Fallback (D-DS-115).** A join that cannot be closed (two pieces leaving a vertex under half a degree apart, or a polygon that would cross itself) falls back to PS-1's square-ended band for those pieces and raises the info finding `PL-GEO-06`: "This corner could not be drawn cleanly; check the walls meeting here."
- **Openings and outputs (D-DS-116).** Openings cut each face polygon square to the wall. `wallBands` (SVG and the canvas) is now a wrapper over the cut faces; `wallSolids` extrudes them for the 3D view (sills, lintels and window glass as before); `wallBoxes` keeps PS-1's boxes for callers that read boxes. DXF keeps PS-1's bands until the shared writer (DS-062); only its room area labels change.
- **Wall types (D-DS-111).** `WALL_TYPES` in `india.ts`: External 230 mm and Internal 115 mm (PS-1's assumptions, moved from `model.ts`, which still exports `EXTERIOR_WALL_MM` and `INTERIOR_WALL_MM`), Partition 75 mm and Glass 50 mm (Tatva assumptions, REVIEW). Changing a wall's type brings the new default thickness only if the wall still had the old default. The generator still makes External and Internal walls only.
- **Columns (D-DS-114).** Columns are drawn, never designed: Tatva does not size columns or beams; a structural engineer does. Every size comes from the person (100 to 3,000 mm, the contract's range); there is no default size. `PlanColumn.rotation_deg` (contracts 0.59.0) is optional. A column inside a room takes its area out of that room; one over a wall is drawn with the wall's fill and counted once. `PL-COL-01` (warning) when a column overlaps a door or window. The walls layer lock covers columns.
- **Timing.** Machine-specific, on the development laptop (Apple M1, other work running): `analysePlan` plus `validatePlan` plus `wallFaces` on the 100-wall angled plan, median of 40 runs, 5 to 10 ms (budget 16 ms); faces for 400 walls in 20 stars of 40 pieces, 3 ms; faces for 400 walls all crossing (about 160,000 pieces), about 1.3 s, and `analysePlan` on that plan about 1.2 s on the loaded laptop (DS-013 measured 645 ms quieter).

## 2.7e Areas: definitions and sources (DS-014)

Every area line in the Quantities tab carries its definition; a line that cannot be computed shows "Needs a closed outer wall" instead of a number.

- **Room floor area (D-DS-113).** The area inside the room's wall faces (the centre-line outline offset inwards by half each wall, with the face join rules), less each hole grown to its walls' outer faces, less columns and free wall pieces standing in the room. Least width is measured on that inside outline.
- **Carpet area (D-DS-112).** As defined in the Real Estate (Regulation and Development) Act, 2016, section 2(k) and its Explanation (Gazette of India Extraordinary, Part II section 1, No. 17, 26 March 2016), read on 8 November 2026 from the copy hosted by the Government of Tripura, `https://udd.tripura.gov.in/sites/default/files/2023-10/The%20Real%20Estate%20%28Regulation%20And%20Development%20%29%20Act%2C%202016_compressed.pdf` (the India Code copy did not load; DS-017 S6 and S7). Paraphrase: the net usable floor area of an apartment, including the area under internal partition walls, excluding the area under external walls, service shafts, exclusive balcony or verandah area and exclusive open terrace area. Tatva computes: the floor of every closed room except balconies, plus the area under walls that are not External and have a counted room on both sides. Columns and free wall pieces inside a room count as internal partitions (Tatva reading). No service shafts, verandahs or open terraces are modelled. Section 2(k) is written for an apartment: for a plotted house the figure is "carpet area by the RERA 2(k) method", not a RERA registration figure.
- **Built-up area (D-DS-112).** Tatva definition, not a statutory term: the floor area of every closed room (balconies included) plus the area under all the walls around them. Neither the Act nor DS-017's national rows define it.
- **Footprint.** The `outline` line: the area inside the outer faces of the outer walls, each closed group of walls counted once (PS-1 used the bounding rectangle).

## 2.7f Levels, stairs and voids (DS-015)

- **Model.** `plan-2` levels (DS-006) carry a name, an order, an elevation with provenance and an optional clear height and slab. A level's height is its clear height, else the plan's `wall_height`; levels are stacked when the one above starts at this level's elevation plus its height plus the upper slab (D-DS-130). Stairs keep DS-006's shape (start corner, quarter-turn rotation, width and total going with provenance, riser count, riser height, going) plus the optional `landing_mm` and `turn` (contracts 0.61.0). Voids are floor openings on one level; a stair's opening links to its stair (`stair_id`) and must lie on the level the stair reaches (contract refine). Findings carry `level_id` on plans with more than one level.
- **Engine.** `plan/levels.ts` (add with copy of the outer walls or everything, rename, height and elevation with "keep floors stacked", delete with cascade; `focusLevel`; `PL-LVL-01`), `plan/stairs.ts` (geometry for straight, L and U stairs, the plan symbol, 3D blocks, commands, the linked opening, checks), `plan/voids.ts` (commands and checks). `analysePlan` takes each void's overlap out of the room it is in, so floor, carpet and built-up areas leave openings out. `validatePlan` checks every level, then stairs, voids and the level stack; reachability runs across levels from the lowest level's entrance doors, through stairs (D-DS-138).
- **Links.** Adding, moving, turning or changing a stair, or changing a level height, re-sets the stair's riser height from the two elevations and moves its opening (the whole footprint, D-DS-135). Removing a stair removes its opening; deleting a level with a stair needs `cascade`.
- **Checks and sources.** `PL-STAIR-01` riser at most 190 mm, `PL-STAIR-02` going at least 250 mm, `PL-STAIR-03` width at least 1,000 mm (750 mm note for two-storey row housing named), `PL-STAIR-05` at most 12 risers in a flight: Model Building Bye-Laws 2016 clauses 4.17.2 to 4.17.4.1, p.57, national advisory values read 8 Nov 2026 (D-DS-133). `PL-STAIR-04` landing at least the stair width is a labelled Tatva assumption; headroom is not checked (D-DS-134). `PL-STAIR-06` (foot or head outside a closed area) and `PL-VOID-01` (no or too small an opening) are errors; `PL-VOID-02`, `PL-VOID-03` and `PL-LVL-01` warnings. The current national code is SP 7:2026 at BIS (it superseded SP 7:2016); it is a paid standard and was not read, so none of its values are used.
- **Editor.** A floor switcher above the canvas ("Ground floor, 0 m"), Page Up and Page Down, Add floor (empty, outer walls or everything from a chosen floor) and Delete floor (names what goes with it; Cancel first). The canvas sees the active floor only (`focusLevel`, D-DS-137) and draws the floor below faintly (toggle "Show floor below"), and the stairs and openings on the floor (UP with walking line, arrow and cut line below; DN dashed above). The Stair tool: press at the foot, drag the way up, release; the stair inspector shows kind, width, going, risers with the computed riser height, landing and turn, and its findings. Checks are grouped by floor with a floor filter; a finding on another floor switches to it. Quantities show this floor or the whole home. 3D shows the active floor with its stairs and the note "Whole-house 3D with all floors comes later". Exports draw the active floor and name it; the plan file holds every floor.
- **Not yet.** Floor generation (DS-021), stacked 3D (DS-038), snapping to the floor below, spiral stairs, lifts and ramps.

## 2.7g Plot, site and screening rules (DS-018)

- **Model.** `PlanScene.site` (contracts 0.62.0, optional): the plot as a simple polygon of 3 to 12 corners in integer mm (positive shoelace area in plan numbers; edge i runs from corner i to i + 1), each edge's length provenance and optional class override, road edges with widths, the entrance edge and the rule set. True north is the plan's `north`. Plans without a site keep the PS-1 `plot` rectangle and PL-GEO-05; the setup screen offers to convert the rectangle (D-DS-145).
- **Facing.** Worked out only from a north and an entrance edge the person set (`siteFacing`); the orientation step starts on "I don't know". The road side answer ("faces east") is turned into a north for the drawing (`northForEdgeFacing`). Nothing is geocoded or looked up.
- **Edges and envelope.** Road edges are front, the farthest edge from the widest road is rear, the rest sides; the person can override any edge (D-DS-146). `buildableEnvelope` moves each edge in by its setback with DS-014's half-plane and offset code, handles reflex corners (tested on an L-shape), and refuses a collapsed or unworkable envelope with a plain reason.
- **Rule data and versioning.** `packages/design/src/plan/site-rules/`: the 62 VERIFIED national rows (Model Building Bye-Laws 2016, read 8 Nov 2026) copied field for field from DS-017's proposal; `SITE_RULES_VERSION` `site-rules-2026.11-v1`; no city rule set until SD-03 is decided and DS-017 part B verifies rows (README in that folder). `resolveSiteRules` picks rows by plot area and road width band for residential plots; two matching rows are reported and that check skipped (D-DS-147).
- **Checks.** PL-SITE-01 walls or columns outside the envelope (all floors), PL-SITE-02 coverage, PL-SITE-03 FAR over all floors at or above the ground, PL-SITE-04 height and floors from the levels, PL-SITE-05 no road, PL-SITE-06 an older or missing rule set. Each `source` names the document, clause and date read, or "your numbers". Basis is `guideline` for national rows and `assumption` for typed numbers; `regulation` is kept for verified statutory rows, of which there are none yet.
- **Screening wording, and why no approval is claimed.** Every site message ends with "Screening only: confirm with your local authority." Rules differ by authority and plot, a zoning plan can override a table, and Tatva has verified only national advisory rows, so a site check can only flag; it is never an error and never moves the status ladder. No site string uses approved, compliant, sanctioned or passes, and tests grep for them (D-DS-148).
- **Brief and generator.** `checkBriefOnSite` checks the brief against the envelope area capped by coverage and FAR, and refuses with the reason and a computed plot size. With a rectangular envelope the wizard pre-fills the largest outer size and `generatePlansOnSite` moves the plans inside it; other shapes wait for DS-019. The API recomputes everything from the saved site; `POST /plans/generate` takes an optional `site` (D-DS-149).
- **Editor.** Plot setup (shape by rectangle, edges and turns, or corner positions; roads with a list as well as the drawing; orientation; rules; result with each limit's source as a link and the notice) opens from the brief wizard, the blank start and the inspector's "Plot and site" section. The canvas draws a Site layer (plot, roads labelled with width, the dashed envelope, setbacks) that the person can hide.
- **Not yet.** City rule sets (SD-03), generation inside non-rectangular envelopes with v1 (generator v2 does it, DS-019), drawing the plot by clicking on a grid, snapping to the setback line, fire, parking and landscaping rules, group housing and commercial plots.

## 2.7h Generator v2 (DS-019)

- **What it is.** `generatePlansV2({ brief, site }, onStage, options)` in `packages/design/src/plan/generate-v2/`: a rule-based layout search. No language model, no learned model, no remote service. Generator v1 (`generatePlans`, D-PS-17) is unchanged and stays the default; the API uses v2 when a request says `engine: 'v2'`, or when `features.plan_generator_v2` is on and the request names no engine (D-DS-163).
- **Stages.** `reading_brief` (the brief against the plot: `checkBriefOnSite`, refusing with the smallest change), then per variant `zoning`, `sizing_rooms`, `building_walls`, `placing_doors_windows`, `scoring` and `checking`, reported as they happen (the wizard lists them; no percentage bar).
- **Programme and adjacency.** Rooms, targets and minimums come from v1's `roomsForBrief` and `ROOM_TABLE`, priority adjustments included (`programme.ts`). `ADJACENCY_RULES` in `india.ts` (D-DS-155) holds ten rows, each `must`, `should` or `avoid`, each a Tatva assumption with a reason: attached bathroom from its own bedroom (must), main door into the foyer or living room (must), kitchen beside dining, living with dining, foyer into living, utility beside kitchen, bedrooms on an outside wall, wet rooms together, the study reached without a bedroom (should), and no bathroom door into the kitchen or dining (avoid). There is no Vastu row: new Vastu content waits on SD-13 (DS-051).
- **Zoning and the frame.** The layout is made in a frame with the entrance at the top: the site's `entrance_edge`, else its main road edge, else the top of the plan (v1). The plan turns by whole quarter turns only. Public rooms sit at the entrance, private rooms away from it, service rooms between or beside. Compass directions are never inferred: the person's facing (which way the entrance side faces) is only turned into the sheet top's facing (`topFacingFor`), which the PL-VASTU check and the Vastu score read (D-DS-156).
- **Layout search.** Three strategies, each a slicing structure: A living at the entrance (front band, service band with a connector, passage, back band), B kitchen beside living (front band with the kitchen, passage, back band), C side corridor (front band, then a corridor from front to back with rooms off one or both sides). Free parameters: band depths, room orders, the corridor's position, corridor trimming, attached-bath corners and whether a band cut moves onto a corner of the envelope. A seeded generator samples 360 layouts per strategy (`SEARCH_BUDGET`, a tuning value, D-DS-161); each is clipped by the envelope (`clipToRect`, Sutherland and Hodgman with the cell as the window), checked for reachability and `must` rules, and scored from its cells; the best 12 are built, checked with `validatePlan` and kept only with no error, every room reachable and every `must` met. Cuts snap to 50 mm as v1.
- **Shapes.** A bedroom with an attached bathroom in a corner is one L-shaped room of two cells; a trimmed corridor gives its end piece to the end room (another L). Rooms along an angled or stepped envelope are polygons. Walls come from the cells (`build.ts`): a piece shared by two rooms is one interior wall, a piece on the envelope an exterior wall (230 mm), a piece inside one room no wall.
- **Corridors.** Explicit passage rooms 1,050 mm wide on centre lines (`PASSAGE_MM`), keeping 1,300 mm of wall per door along them, opening to the foyer, living or dining through a plain opening; dead ends over 3 m cost circulation points, never forbidden (D-DS-162).
- **Openings.** `planAccess` picks each room's way in (through halls first; a kitchen may lead to its utility or store; a bedroom only to its own bathroom); a relaxed pass is used only when that leaves a room out, and the score says so. Doors go on the longest shared wall piece; the main door on the entrance side; windows sized to one eighth of the floor (HBC 2017) on outside walls of habitable rooms and kitchens; ventilators in bathrooms, utility and store. Interior lengths are `ai_estimate` with confidence 0.5 (a provenance label for a machine estimate, not a model); exterior lengths are `user`.
- **Score.** Six parts, 0 to 100 each, weighted (Tatva assumptions, D-DS-157): room sizes against the brief 25 (mean error against each room's share of the targets), rooms that should touch 25, outside walls for daylight 20, passage space 10, room shapes 10, plumbing rooms together 10. Each variant has `score`, `components` and up to five good and three "to weigh" reasons built from the numbers.
- **Vastu, separately.** `vastuScore` reports "x of y preferences met" from the three existing `VASTU_PREFERENCES` only, and only when Vastu is on and the facing is known. It is never part of the score and never rejects a layout; the search uses it only to break a tie between equal whole-number scores (D-DS-158).
- **Distinct variants.** Two variants count as distinct when at least 0.2 of the room pairs that touch in either do not touch in the other (D-DS-160). With fewer distinct valid layouts, fewer are returned with a plain reason in `problems`; never near-copies.
- **Determinism.** No `Math.random`, no `Date`, no module state (a test reads the sources). The seed is an FNV-1a hash of the canonical JSON of the input with extras, priorities and road order sorted; mulberry32 is written in `rng.ts`. Iteration counts are fixed. The caller may pass a clock check (`overTime`); the API stops at 5 s with "This took too long; try fewer rooms or a simpler plot."
- **Benchmark.** `packages/design/src/plan/benchmark/`: 42 synthetic briefs (a regression set, not a measure of homeowner satisfaction) across 1 to 4 bedrooms, rectangle, L-shaped, splayed and corner plots, every facing, Vastu on and off, every extra and priority, and four refusals. `pnpm --filter @tatva/design bench:plan` writes `benchmark/reports/plan-v2.json` and `.md`. `benchmark.test.ts` asserts the hard targets per fixture (validity, reachability, `must`, refusals, determinism); `should` adjacency, area error and runtime are reported (D-DS-159). Timings: `pnpm --filter @tatva/design test:perf` (on demand).
- **Plot limit counts (BF-040).** Each fixture result in both benchmarks carries `site_findings` (`site01` to `site04`: returned layouts with at least one PL-SITE-01 to PL-SITE-04 warning), `variants_with_site_limit` (layouts with any of the four) and `site_ambiguous` (layouts where a check was skipped because two rules could apply, an `info` finding, counted apart). They come from the same `validatePlan` call as validity, so the generators run no extra time and every output hash is unchanged. Fixture results also carry `site_limits` (plot area, coverage and FAR limit used, worked out with `siteArea` and `resolveSiteRules`; null means "Not checked"). The reports have a "Plot limits (site findings)" section. `benchmark/site-baseline.ts` holds `SITE_LIMIT_BASELINE`, a per-fixture ceiling that `site-findings.test.ts` asserts; BF-042 lowered it to 0 for v2 and multi-floor (D-BF-0400 to D-BF-0402, D-BF-0422).
- **Regression set (BF-041).** `benchmark/regression.ts` holds `plan-regression-v1`: 120 synthetic cases over the `15` section 2 groups (small, medium, large, narrow and wide plots, each with the road on all four sides; L, trapezoid and cut-corner plots; room sets; row house and villa; one to three floors; five bedrooms; Vastu follow, where practical and off; impossible cases). Sizes are typed in feet and converted in code; they are test inputs, not statistics. Each case states its expectation as data: options with zero hard findings, `cannot_fit` with a cause, or `not_supported` with the contract's words. Hard findings are defined once in `regression-expect.ts` (`hardFindingsOf`, D-BF-0410). A case that fails today carries a `known_gap` naming BF-042, BF-043 or BF-044 and how it fails; `regression.test.ts` fails if a gap closes silently or fails differently. Run the test with `pnpm --filter @tatva/design exec vitest run src/plan/benchmark/regression` and the report with `pnpm --filter @tatva/design bench:plan:regression` (writes `benchmark/reports/plan-regression.{json,md}`). On 14 Nov 2026: 29 cases hold, 91 are known gaps (BF-042 40, BF-043 48, BF-044 3), and no case yet returns options with zero hard findings (D-BF-0410 to D-BF-0414).
- **Allowed footprint, frame shrink and hard site limits (BF-042).** `plan/site-limits.ts` `allowedFootprint(site, rules, floors)` works out, in one place, the footprint a plot allows per floor: min(buildable area after setbacks, coverage % x plot, FAR x plot / floors above ground), skipping a limit that is absent or that two rules could set (listed in `not_checked`, shown as "Not checked"). `checkBriefOnSite` uses it with one floor (refusal words unchanged). Generator v2 and the multi-floor path pass it to `makeFrame`, which shrinks the frame when coverage or FAR is the limit: rear first in 50 mm steps to `minFrameDepth`, then the side without a road, keeping the entrance edge and one piece (D-BF-0420). `plan/cannot-fit.ts` holds `CannotFit` (`cause`, calculated `numbers`, the `limit` with its basis and source, `relax_suggestions` that each pass the same fit precheck); area and rule cap refusals carry it (`rule_cap` when coverage or FAR is the limit, `too_small` when the buildable area is). BF-043 reuses the type; it is not in contracts. `plan/hard-checks.ts` makes `PL-SITE-01` to `PL-SITE-04` (as warnings) hard: the generators drop a candidate with one and try the next (D-BF-0422). `openSpaceOf(plan)` measures the plot less the largest footprint; the Site layer and thumbnails draw it as "Open space (garden or parking)" (D-BF-0423). On 14 Nov 2026: v2 0 of 52 layouts with a plot limit finding (BF-040: 21), multi-floor 0 of 6 (3); v1 unchanged at 9 of 30 (BF-043).
- **Where it runs.** In the browser (the wizard) and the API. No Web Worker yet: measured in Node, a 4BHK on a rectangle runs at a p95 of 217 ms (10 runs), under the 300 ms threshold; the browser time is a Playwright step not yet run (D-DS-164).
- **Not yet.** A solver (DS-020), furniture (DS-036), kitchen and wet-area detail (DS-052). v2 fills the whole buildable envelope, so on a plot whose coverage or FAR limit is below the envelope area the layout gets PL-SITE-02 warnings: 21 of 52 benchmark site variants, measured by BF-040 on 14 Nov 2026 (s05, s06, l02, l04, t02, t04 and c04, 3 each; one t04 variant also has PL-SITE-01).

## 2.7i Multi-floor generation (DS-021, part of generator v2)

- **What it is.** `generatePlansMultiFloor({ brief, site }, onStage, options)` in `packages/design/src/plan/generate-v2/multifloor.ts`: homes on two or three floors, built on generator v2's search. No language model, no learned model. The API sends every brief with two or three `floors` here, whatever `engine` or `features.plan_generator_v2` says, because v1 cannot lay out floors; a brief with one floor in `floors` is read as the single-floor brief it means; single-floor routing is unchanged (D-DS-179).
- **Definitions (D-DS-175).** G+1: two floors, each with its own programme, each possibly its own home with its own kitchen, one stair. Duplex: one home over two floors, one kitchen, an internal stair. G+2: three floors, the G+1 rules extended. An outside stair is its own stair hall inside the buildable area with its own outside door at the foot (DS-015's PL-STAIR-06 needs the foot inside a closed area), so the floor above is reached without passing through the ground-floor home. Tatva lays out up to three floors (D-DS-176); `PlanLimits.levels` stays 6 for drawing.
- **Brief (contracts 0.64.0).** Optional `PlanBrief.floors` (1 to 3 `PlanFloorBrief`: bedrooms and bathrooms 0 to 4, kitchen `closed`, `open` or `none`, extras, optional `living` for a family lounge, optional `label`), `stair` (`internal`, `external`, `either`) and `kind` (`single`, `g_plus`, `duplex`). Contract refinements refuse four floors, a duplex without exactly one kitchen and a G+1 without a ground-floor kitchen.
- **Per-floor programmes (`floors.ts`).** Each floor is a room list with `roomsForBrief`'s rules: a floor with a kitchen also has living and dining; a floor without one holds bedrooms, bathrooms, study and balcony (so a duplex keeps its shared rooms with the kitchen). Bedroom numbers run on through the floors of one home. An upper floor with no shared room puts its study, else a bedroom, at the stair side so the layout has a front band. Elders at home moves one bedroom and one bathroom down when the ground floor has none (D-DS-178).
- **Stair core (`stair-core.ts`, D-DS-177).** Values: width 1,000 mm (PL-STAIR-03) and going 250 mm (PL-STAIR-02), the smallest the verified checks allow; floor to floor 3,000 mm, DS-015's default level height (slab not known, read as 0); risers from `suggestRiserCount` (16 of 187.5 mm). Kinds in order: straight, then U with a landing (`dog_leg`); each is checked with DS-015's `stairFindings` and a kind with any regulation-basis PL-STAIR warning is dropped (a straight stair at 3 m has 16 risers in one flight, over the 12 of PL-STAIR-05). The hall is the stair footprint plus a 1,200 mm landing strip where it starts and arrives and a 150 mm clearance to the wall lines (both Tatva assumptions), on a side wall: beside the entrance, at the centre, or at the rear. An internal stair's strip faces into the home; an external one's faces out. The hall is in the same place on every floor; DS-015's `add_stair` places the stair and its linked opening (`stair_well`) on the floor above.
- **Floors round the hall.** Each floor's rooms are laid out in the buildable rectangle less the hall (`carveHall`) by v2's `searchStrategy` with the hall as a fixed cell (`LayoutCtx.fixed`). The ground floor keeps its main door; an upper floor is entered from the hall (`entryId`). The hall's doors go only on its landing strip's edges (`doorSegs`); an internal stair starts from a hall, passage, living room or dining area, never through a bedroom. 160 layouts per floor and strategy (`MF_BUDGET`, tuning value, D-DS-181).
- **Wet stacking (`stacking.ts`).** Overlap area of upper wet rooms (bathrooms, kitchen, utility) over wet rooms on the floor below, divided by upper wet area. The floor above is searched after the floor below with its ranking biased towards overlap (`LayoutCtx.bias`), in the same units as the whole-home score. Reported as "Wet rooms stacked" with a plain reason ("Both upper wet rooms sit over wet rooms below: shorter pipes").
- **Walls.** Every floor's outer walls lie on the same rectangle (no projections or cantilevers), so exterior walls stack; a test checks every variant. Interior walls are not aligned for structure: every home carries the note "Walls above are not checked for structure; an engineer must design the structure."
- **Variants and scores (D-DS-180).** Slot A has the stair beside the entrance, B at the centre, C at the rear, each tried with DS-019's strategies (up to eight tries per slot); DS-019's distinctness measure runs over the whole home; a slot that fails is dropped with its reason, never padded. The score is 70 for the mean of the floors' DS-019 scores (its six parts averaged over floors) plus wet stacking 15, stair position 10 (the foot off a hall or living room, the head onto a passage or living room) and circulation across floors 5 (upper rooms reached through halls only). Tatva assumptions. Vastu stays separate and reads the ground floor only.
- **Output.** One `plan-2` scene: levels "Ground floor", "First floor", "Second floor" (renamable), walls, rooms and openings per level (upper ids prefixed with the level id), a room "Stair" on every floor, the stairs (provenance `ai_estimate`) and their openings. `origin.variant` is `v2-mf:A` and so on. Every variant passes `validatePlan` on every level with no error and no unreachable room.
- **Refusals.** Four floors ("Tatva lays out up to three floors."), a duplex without one kitchen, the plot's typed or national floor and height limits (screening wording and the source), a floor whose rooms need more than it gives, a floor that has room for its rooms only without the stair ("The stair needs about 9.4 m² on each floor; ..."), a total over the FAR limit, and, for now, a buildable area that is not a rectangle (D-DS-181). A timeout gives DS-019's text and offers fewer floors.
- **Stages.** `reading_brief`, then per layout `placing_stair`, per floor `zoning`, `sizing_rooms`, `building_walls`, `placing_doors_windows`, then `stacking`, `scoring` and `checking`; the callback gets the layout and the level.
- **Benchmark.** `packages/design/src/plan/benchmark/multifloor.ts`: 20 synthetic briefs (G+1 with one and two kitchens, duplex, G+2, outside stair, either, elders, sites, four refusals). `pnpm --filter @tatva/design bench:plan:multifloor` writes `benchmark/reports/plan-v2-multifloor.json` and `.md` and reruns DS-019's benchmark against its committed report (42 of 42 single-floor outputs unchanged). Hard targets at 100 per cent, asserted per fixture in `benchmark.test.ts`: validity, reachability across levels, stair valid, void linked, exterior walls stacked, refusals and determinism (D-DS-182). The worst G+2 brief's time is on demand (`test:perf`).
- **Wizard.** An independent house gets a Floors step after Home (one floor, G+1, duplex; G+2 behind "More floors"; stair inside, outside or either) and a per-floor room picker; flats keep their five steps. Layout cards show one thumbnail per floor, the whole-home score, the stacking reason, the notes and the ground-floor Vastu line. Opening a layout opens the editor on the ground floor with DS-015's floor bar.
- **Not yet.** Projections and balconies outside the ground floor's footprint, structure, L-turn stairs, plots that are not rectangles, terraces and roofs, whole-house 3D (DS-038), kitchen and bathroom fit-out (DS-052).

## 2.7j Bill of quantities (DS-056)

- **What it is.** `planBoq(scene, { generated_at, plan_id, version, units, analyses })` in `packages/design/src/plan/boq.ts` turns a plan into a room-wise bill of quantities (`PlanBoq`, `boq-1`, `packages/contracts/src/plan-boq.ts`). Pure: no clock, no I/O. `planQuantities` (the whole-plan list) is unchanged; the BOQ is a second view beside it.
- **No rates.** No price, rate, amount, currency or wastage field exists in the shapes, and they are strict, so a contract test refuses such keys (D-AID-09; SD-12 is RECOMMENDED, not decided; D-DS-074: AI never sets a rate). Every BOQ carries the fixed disclaimer: "Quantities only, from the plan as drawn. No rates or prices. Lines resting on estimated lengths must be measured before ordering. Wastage is not included."
- **Room categories and formulas.** Per closed room, grouped by floor: flooring (floor area inside the wall faces, DS-014, less columns, free wall pieces and floor openings), skirting (inside face perimeter less door and open passage widths), wall finish (inside face perimeter times the floor's clear height less every opening on the room's faces; an interior wall gives one face to each room), ceiling (flat ceiling assumed, equal to the floor area, D-DS-191), doors, windows and ventilators by type (one line per size and swing or sill, counted in the room on the swing side, D-DS-190; a window with a sill of 1,800 mm or more is a ventilator, D-DS-194), electrical points (not modelled in plans yet, so no lines and a note) and furniture (count per catalogue or template reference when placements exist). The wording follows the room designer's `quantities()`; a test shows both agree within 0.01 on a one-room plan.
- **Whole-home lines.** Carpet area (RERA Act 2016 section 2(k) method, with DS-014's citation in the notes) and built-up area (Tatva definition) summed over floors, external wall face area, internal wall length, masonry face area net of openings, and the door, passage, window and ventilator schedule totals (D-DS-198).
- **Measurement state.** Each line has `depends_on_state` (the weakest state of the walls, height and openings it uses, via `weakestState` and `stateOfSource`), `source_counts` (how many of those lengths come from each `PlanSource`) and `caution`, set when any length is `ai_estimate` or `extracted`, shown as "Rests on estimated lengths: measure before ordering" (D-DS-196).
- **Units.** `QuotationUnit` words (`sq_m`, `running_m`, `nos`; `sq_ft` and `running_ft` in feet) so a later hand-off to a professional's quotation, where the professional enters rates, loses nothing. Two decimals, rounded once from millimetres; feet from millimetres, never from a rounded figure (D-DS-192). The web view shows both units.
- **Rooms that cannot be measured.** A room whose walls do not close is listed as "Rooms not closed" with its reason and no lines, never a zero area; an engine fault in one room lists it under "Could not measure" and the rest of the BOQ is returned. A plan with no walls says "Draw or generate a plan first." and its CSV is the header row only.
- **CSV.** `boqCsv(boq)`: UTF-8, no byte order mark (D-DS-193), RFC 4180 quoting, CRLF, header `Level, Room, Category, Item, Quantity, Unit, Formula, Measurement state, Caution`; a cell starting with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with a single quote. Rooms sort by floor, then name, then id, and lines by category, so the same plan gives the same bytes.
- **Where it runs.** API: `GET /api/v1/plans/:id/boq` (JSON) and `GET /api/v1/plans/:id/boq.csv` (`text/csv; charset=utf-8`, `attachment; filename="<title>-v<n>-boq.csv"`), both owner only, `?version=n` and `?units=metric|imperial`, computed from the stored version with the version's save time as `generated_at` (D-DS-197). Web: the Quantities tab's "By room" view (`BoqView.tsx`) and Export's "BOQ (CSV)" and "BOQ sheet (print)" (A4, browser print, `boq-print.ts`), computed on the device. "Get prices" is shown as unavailable until DS-058.

## 2.7k DXF layer standard (DS-062)

- **One writer.** `packages/design/src/dxf/writer.ts` holds the only DXF writer (`DxfWriter`, `dxfDocument`, `dimension`, `num`, `ascii`, `blockName`): ASCII R12 (AC1009), millimetres stated in a NOTES text (no `$INSUNITS`, D-DS-211), LINE, TEXT, BLOCK and INSERT only, no handles or timestamps. The room designer (`export-dxf.ts`, `sceneToDxf`) and Plan Studio (`plan/dxf.ts`, `planDxf` and `planDxfByLevel`) both use it.
- **Layers.** The standard is the table at the top of [`packages/design/src/dxf/layers.ts`](../../packages/design/src/dxf/layers.ts) (`DXF_LAYER_STANDARD`): WALLS, OPENINGS, STRUCTURE, SERVICES, FURNITURE, DIMS, NOTES (TB-10's colours), ROOMS and STAIRS. PS-1's TEXT layer is retired (D-DS-210).
- **Rooms.** `sceneToDxf` output is frozen byte for byte by `dxf/room-golden.test.ts` (the API route `GET /design/projects/:id/export` serves it). `{ furniture: 'blocks' }` writes furniture blocks instead of lines.
- **Plans.** One file per level, lowest first, all in one frame (y flipped about the plan's largest y, D-DS-212, D-DS-213): wall faces, openings, columns, rooms with name and area, stairs and floor openings, furniture blocks, dimensions (exterior walls, rectangular rooms, the member's own) with " est." from `stateOfSource`, notes with status and disclaimer (D-DS-214, D-DS-215, D-DS-217). The Export dialog downloads every floor's file.
- **Tests.** `dxf/dxf.test.ts` reads every output back with `dxf-parser` (dev dependency only, D-DS-216).
- **Next.** DS-063 (drawing sheets) and DS-064 (project package) call `planDxfByLevel` from the worker.

## 2.7l Drawing sheets (DS-063)

Drawing sheets are made on the server from a saved plan version, as ADR 0007 asks (D-DS-250 to D-DS-258).

1. `POST /api/v1/plans/:id/exports/sheets` (owner only; 404 unless `features.plan_studio` and `features.plan_sheets` are on) checks the version and levels, inserts a `plan_exports` row (0043) with the options, writes `plan_sheets_requested` in the same transaction, and queues J-39 `j39-plan-sheets` on the `exports` queue with jobId `j39-<id>`. A second request returns the active export (200).
2. The worker (`apps/worker/src/jobs/plan-sheets.ts`) claims the row (`reading_plan`), reads only that version joined to its owner, upgrades it, sets `drawing_sheets` with the sheet count, renders through the pure `renderPlanSheets` (`apps/worker/src/exports/plan-sheets-pdf.ts`), writing `progress_done` after each sheet and stopping at the next sheet if the row was cancelled, then sets `writing_file`, stores `exports/plans/<id>.pdf` as a private `plan_export` file and marks the row `ready`. Faults end as `failed` with `render` or `plan_gone`; logs carry ids and error names only.
3. `GET /api/v1/plans/:id/exports/:exportId` returns the stage and, when ready, a signed link with the setting's life (at most 3,600 s); storage keys are never returned. `DELETE` cancels a running export or removes a ready one and its file (`plan_sheets_delivered`).
4. The J-39 sweep (every 15 minutes, maintenance queue) removes every export and file older than `features.plan_sheets.sweep_after_minutes`. Account deletion removes the person's rows and marks their files for J-15.

Sheets are A4 or A3 landscape: a title block, a notes strip with the fixed disclaimers, one plan per level at one standard scale with a scale bar, a north arrow only from `planNorth`, then door, window, furniture and material schedules continued over sheets. The web card in the Export dialog needs the plan saved to the member's account; until web sign-in exists it shows why it cannot be used.

## 2.7m Home requirements (BF-030)

The beginner conversation keeps what the person wants in `HomeRequirements` (`packages/contracts/src/plan-requirements.ts`, `schema: 'home-req-1'`), apart from the plan (`PlanScene` is `.strict()`; BF-080 decides the project file). Each value has an entry in `sources` when the person said it (`said`, with the quote), answered a question (`answered`, with the answer label) or Tatva assumed it (`assumed`). No entry means "Not known yet". Decisions D-BF-0300 to D-BF-0309.

| Field | Values | In `PlanBrief` |
|---|---|---|
| `home` | `HomeKind` or null | `home` (base value when null, marked assumed) |
| `plot` | `{ width_mm, depth_mm }`, 3,000 to 60,000, or null | `plot_width_mm`, `plot_depth_mm`; required, never taken from the base |
| `plot_area` | `{ value, unit: sq_ft, sq_yd, sq_m or gaj }` or null | Not carried (an area is not yet a size) |
| `facing` | `Facing` or null | `facing` (stays null when unknown) |
| `north` | `{ bearing_deg, source: user, drawing or same_as_facing_assumed }` or null | Not carried (BF-191) |
| `floors` | `{ count: 1 to 3, layout: PlanHomeLayout or null }` or null | `floors`, `kind`; two or three floors without a programme use `defaultFloorProgramme`, marked assumed |
| `floor_programme`, `stair` | optional, as `PlanBrief` | `floors`, `stair` (lossless round trip) |
| `bedrooms`, `bathrooms` | 1 to 4 or null | same (base value when null) |
| `attached_baths` | 0 to 4, at most `bathrooms` and `bedrooms`, or null | Not carried (BF-044) |
| `kitchen` | `open`, `closed` or null | `kitchen` (base value when null) |
| `extras`, `priorities` | arrays, at most 6 | same |
| `parking_cars` | 0, 1, 2 or null | Not carried (BF-044) |
| `elder_bedroom_ground` | boolean or null | Not carried (BF-044) |
| `vastu_mode` | `follow`, `practical`, `off`, `unknown` (default) | `vastu` is true for `follow` and `practical` |
| `vastu_preferences` | optional ids | same |
| `units` | `PlanDisplayUnits`, default `imperial` (SD-29) | Not carried |
| `budget` | `BudgetBand`, default `unknown` | `budget` |
| `wishes` | up to 10 texts of 1 to 200 characters, shown as plain text only | Not carried |

Engine (`packages/design/src/plan/requirements.ts`, pure, never throws):
- `emptyRequirements()`: every field "Not known yet".
- `requirementsFromBrief(brief, fromWords, { unquoted })`: quoted fields are `said`; unquoted fields are copied and `assumed` (`assume`, the wizard and round trip) or left unknown (`unknown`, the conversation).
- `briefFromRequirements(req, base)`: `{ ok: true, brief, assumed }` or `{ ok: false, needs }`; the round trip `briefFromRequirements(requirementsFromBrief(b)).brief` equals `b` (200 fast-check runs).
- `applyRequirementPatch(req, patch, 'said' | 'answered')`: each field needs its quote; a field that would break the schema is left unchanged and returned in `dropped`.

`InterpretResult` (`requirements`, `commands`, `question`, `answer`, `refusal`, `not_understood`) carries `reader: 'rule' | 'model'` on every branch for the honesty label. No route uses these shapes yet (BF-110).

## 2.7n Simple and Advanced modes (BF-011)

The server switch `PLAN_STUDIO_SIMPLE=on` (read in `apps/web/src/app/site/studio/plan/page.tsx`, off unless set) offers two editing modes. With it off the editor is the PS-1 editor, unchanged, and no mode control renders.

- **The mode** is a device setting, `'simple'` or `'advanced'`, under `tatva.plans.mode.v1` in browser storage. It is read and written only through `readMode` and `writeMode` in `PS/prefs.ts` (default and any unknown value: Simple; blocked storage: the visit only). `PlanStudioApp` holds it and passes `mode` and `onModeChange` to `Editor` as props; `Editor` keeps no mode state, and the mode is never stored in a plan, a draft or a plan file (D-BF-0115).
- **Simple** shows Plans, the plan name, the status badge, the saved status, Undo and Redo (with words), a 2D and 3D switch, Export, "Advanced editing", the floor bar for multi-floor plans, and the canvas (select, pan, zoom) with "Read my plan as a list" (the `PlanOutline` in a dialog) and Zoom in, Zoom out and Fit to screen. It hides, without removing, the left panel and its tabs (Assistant included), the inspector, the drawing toolbar, Isometric, Walk, the units switch, Shortcuts, Render, Share and the two drawer toggles. Single-key tool shortcuts are off. Sizes start from `simpleUnits` (`PS/units-display.ts`: feet and inches unless the plan is metric, SD-29's recommendation); canvas labels move to the helper in BF-060.
- **Advanced** is the PS-1 editor with one control added: "Back to simple view", first in the top bar's right group.
- Switching says "Advanced editing is on" or "Simple view is on" politely and keeps focus on the switch. Decisions D-BF-0110 to D-BF-0116. Tests: `PS/mode.test.tsx`, `PS/units-display.test.ts`, `apps/web/e2e/plan-modes.spec.ts` (projects `plan-modes` and `plan-modes-phone`, with `PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on`).

## 2.7o Beginner reader and question planner (BF-031)

The beginner conversation reads a sentence with `readRequirementsByGrammar(text, base?)` and asks what is still missing with `planQuestions(requirements, { asked, notSure, pending })`, both in `packages/design/src/plan/conversation/` and exported from `@tatva/design`. Both are rule-based (no model); the screen labels the reader "Understood by Tatva's rule-based reader (not AI)". Decisions D-BF-0310 to D-BF-0319.

**Reader.** It runs `readBriefByGrammar` (unchanged; the API brief route still uses it), maps the result with `requirementsFromBrief(..., { unquoted: 'unknown' })` so no `DEFAULT_BRIEF` value is passed off as an answer, then reads the beginner fields. Every value is kept only when its quote is in the person's words (`isQuoteOf`), and everything goes through `applyRequirementPatch`.

| Field | Read from (examples) | Not read |
|---|---|---|
| `parking_cars` | "parking for 2 cars", "two car parking", "2 gaadi", "दो गाड़ी की पार्किंग"; "no parking", "parking nahi chahiye" (0) | a bare "parking" or "garage": no count, listed in `pending`; 3 or more cars: dropped and asked |
| `floors` | "single storey", "ek floor" (1); "two floors", "G+1", "do manzil", "दो मंज़िला" (2); "duplex" (2, duplex); "G+2", "three floors" (3) | "ground floor" in a room or elder phrase; G+3 and more; two different counts |
| `elder_bedroom_ground` | an elder word ("parents", "dadi", "मम्मी पापा") and "ground floor", "neeche", "downstairs", "cannot climb stairs" in the same sentence | elders alone (they set only the `elders` priority) |
| `attached_baths` | "2 attached bathrooms", "दो अटैच्ड बाथरूम" | no count written: listed in `pending` |
| `plot_area` | "1200 sq ft", "1,200 square feet", "150 sq yards", "100 sq m", "200 gaj", "२०० गज" | never turned into `plot`; gaj never converted |
| `vastu_mode` | follow: "as per vastu", "strictly", "100% vastu", "vastu ke hisaab se", a bare "vastu"; practical: "if possible", "thoda vastu"; off: "no vastu", "vastu nahi chahiye" | |
| `units` | feet words: imperial; metre words: metric; both: both | yards and gaj set no unit |
| `facing` | Latin forms through `parseBrief` ("east face", "purab mukhi"); Devanagari with "मुखी" here | |
| `wishes` | any sentence nothing above read, in the person's words, plain text, at most 10 | |

When the home kind is not said, it is `independent_house`, marked assumed, with the line "Tatva assumed a house on its own plot, you can change this". An apartment is never assumed.

**Questions.** One at a time, in this order, skipping a field already asked, marked "I'm not sure", or said or answered:

1. Plot, when null (blocking). Plain, from a stated area (width and depth pairs whose product is exactly the area, at most four), or gaj (no options, asks for feet or metres).
2. Floors, when not stated and the home is not an apartment.
3. Bedrooms, when not stated or dropped as out of range.
4. Parking, only when the person said "parking" with no count.
5. Facing, only when Vastu is follow or practical, or a wish mentions sun, light or direction.

Never asked here: budget, kitchen, bathrooms, home kind, Vastu mode (BF-193 owns the Vastu question). Strings are in the BF-010 copy deck under `question.*`; picture keys are `plot-<w>x<d>` (`-m` for metres), `floors-1` to `floors-3`, `bedrooms-1` to `bedrooms-4`, `parking-0` to `parking-2`, `compass-n`, `-e`, `-s`, `-w`.

**Eval.** `apps/api/test/ai/eval/plan-brief-v3.json` is v2 plus 63 beginner cases with `expected_requirements`; `apps/api/test/ai/plan-eval/beginner-reader.test.ts` requires zero invented numbers and records accuracy per language.

## 2.7p Simple home screen and example homes (BF-012)

With `PLAN_STUDIO_SIMPLE=on`, `/studio/plan` opens on `PS/HomeAsk.tsx`, "What would you like to build?"; with it off, `PlanStudioApp` renders the PS-1 home (`PlanStudioHome`, unchanged). `HomeAsk` holds only the words being typed; `PlanStudioApp` keeps the mode, the saved plans and every start, and passes them in (D-BF-0115). Words come from the BF-010 copy deck (`HOME_COPY`, keys `home.*`).

- **Ask box.** A labelled `textarea` (1 to 2,000 characters, as `PlanBriefReadRequest`), the hint as its description, and "Start my design" (the one bronze button). An empty or blank submit shows `home.error_empty` (`role="alert"`, linked by `aria-describedby`). Five example chips fill the box and move focus to it; they never submit.
- **Hand-off (D-BF-0120, replaced by BF-020).** A valid submit now opens the conversation (section 2.7q). The wizard with `initialText` remains for "Looks right, make my designs" until BF-021. The words never go into the address.
- **Other starts.** "Continue my design" (only when something is saved) shows every saved design, newest first, with a thumbnail, "Last changed" date (`en-IN`), "Open {project}" and "Delete {project}"; a plan that no longer parses keeps the PS-1 "could not be read" download. "Upload a plan I have" opens `UploadStart`. "Other ways to start" opens the PS-1 choose dialog (Generate, Upload, Blank), plus "Open a Tatva plan file" in Simple only. "See examples" links to `/studio/plan/examples`.
- **Saving line.** "Your designs are kept in this browser on this device only.", or, when `storageAvailable()` is false, "This browser does not allow saving, so your design will be lost when you close the tab."
- **Focus.** On first load the ask box when nothing is saved, otherwise the `h1`.

**Example homes (D-BF-0122, D-BF-0123).** `/studio/plan/examples` (`apps/web/src/app/site/studio/plan/examples/page.tsx`) is `notFound()` unless both `PLAN_STUDIO=on` and `PLAN_STUDIO_SIMPLE=on` (`examplesEnabled` in `PS/examples-page.ts`), titled "Example homes | Tatva", never indexed. `PS/ExampleHomes.tsx` (browser only) lays out the three fixed briefs in `PS/examples.ts` one at a time with the words "Making three example homes": a 2BHK flat (30 by 40 ft, open kitchen), a 3BHK independent house on a 30 by 40 ft plot facing east with a pooja room, and a 4BHK duplex on a 40 by 60 ft plot facing north (two floors of 2 bedrooms and 2 bathrooms; pooja room below, balcony above; internal stair). One floor uses `generatePlansV2`, two floors `generatePlansMultiFloor` with the wizard's floor summary, so the engine's seed is the hash of the fixed brief. The first layout is used only when `validatePlan` finds no error and no `PL-SITE-*` finding; an example that fails is skipped with "One example could not be made on this device." Each card shows the brief in words, a thumbnail, the room count, the built-up area in sq ft over every floor, and "Example home, made by Tatva's layout engine from the brief shown. Not a real project." "Start from this example" saves the plan with `savePlan` (origin `generated`, as the engine made it) and goes to `/studio/plan?open=<plan id>`; the page reads the id (contract `PlanId`, Simple only) and `PlanStudioApp` opens it, then removes it from the address.

Tests: `PS/home-ask.test.tsx`, `PS/examples.test.ts`, `apps/web/src/app/site/studio/plan/examples/page.test.tsx`, `apps/web/e2e/plan-home.spec.ts` (projects `plan-home` and `plan-home-phone`, with `PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on`). Decisions D-BF-0120 to D-BF-0125.

## 2.7q Conversation shell (BF-020)

With `PLAN_STUDIO_SIMPLE=on`, "Start my design" on the Simple home opens the conversation (`PS/conversation/`) instead of the wizard; the wizard stays behind "Other ways to start". Words come from the BF-010 copy deck (`CONV_COPY` in `PS/conversation/copy.ts`).

- **Pieces.** `ConversationScreen` (top bar with Back, the empty plan area "Your plan will appear here", the draft) holds `Conversation`, which renders `MessageList` (a `role="log"` named "Conversation with Tatva", each message with "You" or "Tatva" as visible text), `Composer` ("Tell Tatva what you would like", Send as the one bronze button; Enter sends, Shift and Enter makes a new line) and the two live regions (DS-030 `LiveRegions`: polite for each new Tatva reply without its label, assertive for errors only). `Conversation` takes `{ turns, onTurns, interpret, context, layout, mode }`; `mode` comes from `PlanStudioApp` (D-BF-0115). Message text is rendered as text, never markup.
- **States (D-BF-0206).** `PS/conversation/turn-machine.ts` is a pure reducer: `idle`, `reading`, `asking`, `confirming`, `generating`, `ready`, `editing`, `error`, and events `send`, `result`, `fail`, `retry`, `cancel`, `confirm`, `generated`, `applied`, `ask`, `reset`. "Rest" is `ready` with a plan, `idle` without. `error` remembers `reading` or `generating` for `retry`. A `seq` number makes a late result after `cancel` (or after a newer sentence) be ignored. Nothing sends `applied` (BF-072, BF-073) yet; BF-021 sends `ask` for each question.
- **Interim reader (D-BF-0203).** `ruleInterpret(text, context)` in `PS/conversation/interpret.ts` runs BF-031's `readRequirementsByGrammar` in the browser and returns a `requirements` `InterpretResult` (`reader: 'rule'`) whose patch holds only the fields newly said, or `not_understood` with the first three home examples when nothing but a wish was read. The reply lists everything understood so far under "Here is what I understood"; BF-021 replaces it with the understanding card. "Looks right, make my designs" opens the brief wizard with the person's words until BF-021; the plan it makes takes the draft's id.
- **Storage (D-BF-0201).** `PS/conversation/draft-store.ts` is the only reader and writer of `tatva.plans.draft.v1` (`{ id, conversation, requirements }`, before a plan exists) and `tatva.plans.conversation.v1.<planId>` (after). Both are parsed with the contracts on read (`PlanConversation`, `PlanConversationTurn`, `HomeRequirements`; contracts 0.74.0, D-BF-0200); a damaged or newer entry is dropped. Neither holds the mode. When storage is blocked or full the conversation works for the visit and says "Not saved on this device. Your conversation will be lost when you close the tab." once. "Continue my design" shows "Continue where I left off" first when a draft exists. BF-080 moves both keys to IndexedDB.
- **Layout (D-BF-0202).** At 1200 px and wider a right panel 25 rem (400 px) wide; 768 to 1199 px a right drawer with Close and "Talk to Tatva"; under 768 px a bottom sheet with peek (at least 15 percent of the viewport height, and tall enough for the composer), half (50 percent) and full (92 percent), a drag handle, and "Show more" and "Show less" as the non-drag way. Escape lowers the sheet to peek (or closes the drawer). `visualViewport` lifts the sheet above the phone keyboard. Reduced motion removes the sheet animation.
- **Honesty labels (D-BF-0204, D-BF-0205).** `PS/honesty.ts` is the one home of `HONESTY_LABELS` (the five labels of `07` section 6) and `assertNoAiWord`, which removes exactly those strings and then fails on any remaining "AI". Every Tatva reply shows the label for its `result.reader`; the model label is never rendered (no model path exists). `PS/conversation/no-ai-word.test.tsx` checks every message type and every machine state, and `e2e/plan-conversation.spec.ts` checks the live page.

Tests: `PS/honesty.test.ts`, `PS/conversation/turn-machine.test.ts`, `PS/conversation/conversation.test.tsx`, `PS/conversation/no-ai-word.test.tsx`, `packages/contracts/src/plan-conversation.test.ts`, `apps/web/e2e/plan-conversation.spec.ts` (projects `plan-conversation` and `plan-conversation-phone`, with `PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on`). Decisions D-BF-0200 to D-BF-0206.

## 2.7q2 Requirement conversation (BF-021)

With `PLAN_STUDIO_SIMPLE=on`, the conversation now reads the first sentence, shows "Here is what I understood", and asks only the essential questions, one at a time.

- **Flow (D-BF-0210).** `PS/conversation/requirement-flow.ts` `nextStep` returns the next `planQuestions` question (plot, floors, bedrooms, parking after a bare "parking", facing only with Vastu or a light wish), `ready`, `cap_reached` (four questions) or `blocked` (`plot`). The plot is never assumed, so "Make my designs" waits for it. Asked fields are not asked again; a later sentence that fills the open question's field closes it.
- **Cards.** `UnderstandingCard` lists one line per field with a text badge: "You said" (said or answered, with "From your words" in smaller text), "Tatva assumed", "Not known yet"; sizes in the person's units ("Plot: 30 ft x 40 ft"). `QuestionCard` shows the question (focused when it arrives), the picture options as a group named by the question (`pictures.tsx`, D-BF-0214), "I'm not sure" and "Type my answer"; answered cards are read-only with the answer. On a phone the sheet rises to half height for a question; four options fit in two rows.
- **Answers.** An option applies its patch with `applyRequirementPatch(..., 'answered')`, the label as the quote. A typed answer goes through `ruleInterpret` and must fill the field (D-BF-0213). "I'm not sure" to the plot shows BF-031's `notSureText` with "Upload a plan I have" (the existing upload) and "Type the size later"; to floors or bedrooms it applies the default as "Tatva assumed" (D-BF-0212).
- **Defaults (D-BF-0212).** `withDefaults`: house on its own plot, closed kitchen, bathrooms equal to bedrooms up to four (estimate), one floor for a flat, units from the words. Budget and Vastu stay "Not known yet"; facing is never assumed.
- **Cap and confirm (D-BF-0211).** After four questions, or when nothing essential is missing, Tatva says "I have what I need to start. You can change anything before I make your designs." with "Make my designs", which shows the full card; since BF-032 the card is editable and makes designs (2.7q3).
- **Storage (D-BF-0215).** The flow is the draft's optional `flow` key; cards and questions are ordinary turns, so a reload resumes at the same question. No contracts change.

Tests: `PS/conversation/requirement-flow.test.ts`, `PS/conversation/requirement-conversation.test.tsx` (ten scripted conversations), `apps/web/e2e/plan-requirements.spec.ts` (projects `plan-requirements` and `plan-requirements-phone`). Decisions D-BF-0210 to D-BF-0215.

## 2.7q3 Confirm and correct (BF-032)

With `PLAN_STUDIO_SIMPLE=on`, "Make my designs" now shows the editable "Here is what I understood" card, and "Looks right, make my designs" starts generation from the requirements.

- **Editable card (D-BF-0321).** The confirm card shows every line a person can change, each with one text badge and "Change" (or "Add" on a "Not known yet" line), named for the line ("Change plot size"). `PS/conversation/LineEditor.tsx` opens inline, one at a time: plot width and depth (numeric keyboard, `parseTypedLength`, limits from the contract, D-BF-0323), floors, bedrooms, bathrooms with attached baths, kitchen, extra rooms, parking, the elders' bedroom, front faces, Vastu (the three answers from `03` section 6), budget band, units and wishes. Focus moves into the editor and back to the line's button on Save or Cancel; errors are inline and announced. On a phone the sheet rises to full while editing.
- **set_requirement (D-BF-0324).** Save builds one `set_requirement` tool call (contracts 0.79.0) and `applyEdit` applies it through the engine's `applySetRequirement` ("You said", the edited label as the quote); the field joins `asked`. The tool never changes a plan (`PLAN_TOOL_COMMANDS.set_requirement = []`, the plan mapper refuses it) and is not offered to a model. Its patch shapes live in the leaf `packages/contracts/src/plan-requirement-patch.ts`.
- **Questions after an edit (D-BF-0322).** None, except the facing question once after Vastu is set to follow or where practical with the front direction unknown, within the four-question cap.
- **Generation (D-BF-0320).** The button works only when `briefFromRequirements` returns a brief; otherwise it says "Tatva needs your plot size to draw your home." and moves focus to the plot line's "Add". `PS/conversation/generate-from-requirements.ts` `startDesigns` maps the requirements and makes the layouts once through `generateHome` with the wizard's default engine; the status says "Making designs for your home". `PlanStudioApp` opens `BriefWizard` at its Layouts step (`initialBrief`, `startAt: 'Layouts'`, `initialLayouts`); choosing a layout opens the plan in the editor and the conversation moves to the plan. No layouts: the wizard's explanation is a Tatva message and the card stays editable. Option cards and the cannot-fit screen arrive in BF-050.

Tests: `PS/conversation/understanding-card.test.tsx`, `PS/conversation/generate-from-requirements.test.ts` (the ten BF-021 scripts), `packages/design/src/plan/set-requirement.test.ts`, `apps/web/e2e/plan-confirm.spec.ts` (projects `plan-confirm` and `plan-confirm-phone`). Decisions D-BF-0320 to D-BF-0324.

## 2.7r Vastu engine v2 (BF-191)

`packages/design/src/plan/vastu/` (types, words, north, zones, rules, evaluate). Pure: no clock, no randomness.

- **Rules are data** in the `VastuRule` shape of spec `10` section 3. `rules/default.ts` holds the three active preferences under their BF-190 ids (VR-ROOM-05 kitchen south-east, VR-ROOM-02 master bedroom south-west, VR-ROOM-07 pooja north-east) with `LEGACY_VASTU_IDS` from PL-VASTU-01 to 03; they keep the zone each preference always used. `rules/candidate.ts` holds the 45 BF-190 candidates (42 verified) unchanged, all inactive.
- **Activation** (`activeVastuRules`): nothing for mode `off` or `unknown`; only the three defaults while `VASTU_RULE_SETS.default.decided_source` is null (SD-13 open); never a rule with `verified: false`; narrowed by `vastu_preferences` (old and new ids). `proposedVastuRules()` lists the other 42 for Advanced as "Proposed, not yet in use".
- **North** (`resolveNorth`): a stored north wins over the facing; then a `user` or `drawing` north from the requirements; then north from the facing (`from_facing`, `assumed: true`, never stored); else null and every directional rule is Not evaluated. Spec names map onto the contract: `site_plan` is `drawing`, `same_as_facing_assumed` is `from_facing`. `set_north` no longer clears a facing the person stated (D-BF-1913).
- **Zones** (`zoneGrid`, method `grid3x3`): the area (buildable polygon, else site plot, else plot rectangle or outline, else the box of the nodes) is turned into a north-up frame by the bearing, its box split in thirds each way: `nw n ne / w centre e / sw s se`. A room's zone is the zone of its area centroid; `zoneShares` gives the share in each zone (outer cells run on, so shares sum to 1).
- **Statuses** per rule: Matches (centroid in an accepted zone), Partly matches (centroid outside, at least one third of the area inside; Tatva assumption), Does not match, Not applicable (a condition is false), Not evaluated (no direction, element missing, room not closed, no area, a condition the plan cannot answer, or a check type not modelled yet: fixtures, furniture, the open centre, windows). The main door is read from the site's entrance edge.
- **Plan label**: Matches selected preferences, Mostly aligned (at least 0.6 of the priority weight), Needs attention, Not evaluated; Alternative suggested is set by BF-192 and BF-194 through `alternative_suggested`.
- **Switch**: `validatePlan(plan, analysis, { vastuEngine })` reads v2 only when asked; v1 (four quadrants from `facing`, PL-VASTU ids) is the default everywhere until BF-180, then the flag is removed one release later. Generator v2's `vastuScore` stays on v1 until BF-192.
- **Words**: every Vastu string passes `vastuWordingOk`, which now also bans "100%", "compliant", "guaranteed", "dosh" and "bad luck" (multi-word entries and "%" handled). `VASTU_NO_DIRECTION_TEXT` is the one no-direction string for BF-191 to BF-194.
- **Tool**: `set_north` (bearing, `user` or `drawing`, quote) is in the closed tool list; the quote must name north and state the degrees or the side of the drawing. A site-verified north stays a trust field. The rule-based reader reads "north is 30 degrees" and "north is to the left of the drawing".

## 2.7s generateHome: one entry point with a self-check (BF-043)

Every layout Tatva offers comes through `packages/design/src/plan/generate-home.ts` `generateHome(input, site?, options)` (D-BF-0430). It takes a `PlanBrief` or `HomeRequirements` (BF-030; a missing plot returns `needs`), routes two or three floors to the multi-floor path and one floor to generator v2 (v1 only when Advanced asks for it), passes the hard check hook into the search, checks every returned option again (`validatePlan` plus `engineFindings`; a hard finding there throws in tests and is dropped and logged without the brief in production), stamps `scene.origin.generator = { engine, version }` (`PLAN_GENERATOR_VERSION` 2.1.0) and returns up to three `HomeOption`s with `soft_findings` and `removed { count, by_rule }`, or a `CannotFit`. Callers: the BriefWizard, the API's `plans.service.ts` `generate()` (with `GENERATE_TIME_LIMIT_MS` as `overTime`; the response fills `cannot_fit`), the example homes, and BF-032's `startDesigns`.

**The hard class (`plan/hard-checks.ts`, `HARD_RULE_IDS`, `isHardFinding`).** A candidate with any of these is removed inside the search (`isHard` hook on v2 `finish`, multi-floor `finishFloor` and the whole-home check; `KEEP_HARD` = 24 tries per strategy) and never shown:

| Hard finding | Rule ids | Cause when every candidate is removed |
|---|---|---|
| Any error (walls not closed, overlaps, openings, `PL-STAIR-06`) | severity `error` | `too_narrow` (`stair_no_space` for a stair rule) |
| A room no door path reaches, an upper floor no stair reaches | `PL-GEO-04` | `too_narrow` |
| A plot limit broken | `PL-SITE-01` to `PL-SITE-04` as warnings | `rule_cap` |
| A room under its regulation minimum (HBC 2017) | `RM-01`, `RM-02`, `RM-04`, basis `regulation` | `too_small` |
| Walls on two or more levels and no stair (engine only) | `PL-GEN-STAIR` | `stair_no_space` |
| A missed `must` adjacency (engine only, counted) | `PL-GEN-ADJ` | `too_narrow` |

With the hook the search sizes each regulated room's least width plus `NET_ALLOWANCE_MM` (230 mm, one outer wall) and drops a layout early when a room cannot reach its minimum inside the walls (`generate-v2/net-minimums.ts`, D-BF-0431). Without the hook output is byte-identical.

**The cause table (`REFUSAL_TABLE`, D-BF-0433, D-BF-0434).** Every refusal has a cause and calculated numbers:

| Refusal | Cause | Numbers |
|---|---|---|
| Buildable area narrower than the widest room, or than a room and a passage | `too_narrow` | `width_mm`, `depth_mm`, `min_width_mm` |
| Outer size under 6 m; rooms over the outer size; setbacks leave no area | `too_small` | `width_mm`, `depth_mm`, `min_side_mm`; `need_mm2`, `available_mm2`; `plot_mm2` |
| Rooms over the allowed footprint (BF-042) | `too_small` or `rule_cap` | `need_mm2`, `allowed_mm2`, `plot_mm2`, `envelope_mm2`, limits |
| Floors or height over the plot's rule; FAR over the floors | `rule_cap` | `floors`, `max_floors`; `height_mm`, `max_height_mm`; `need_total_mm2`, `allowed_total_mm2` |
| `makeFrame`: too small or too narrow for outer walls | `too_narrow` | buildable sides, `min_width_mm` |
| Two or three floors off a rectangle; v1 off a rectangle | `shape_unsupported` | `corners` |
| No stair meets the checks; no room for the stair hall | `stair_no_space` | `floor_to_floor_mm`; `hall_mm2`, `need_mm2`, `floor_area_mm2` |
| A floor too small for its rooms | `too_small` | `need_mm2`, `floor_area_mm2` |
| Every candidate removed by hard checks | most common removal | `candidates_removed`, `removed_<cause>`, `need_mm2`, `available_mm2`, sides, `frame_depth_mm`, `min_depth_mm` |
| Time limit | `too_long` | none |
| Unexpected exception or unmapped refusal | `engine_error` | none |

Relax suggestions reuse BF-042's builder and are kept only when the relaxed input passes the area and width prechecks (D-BF-0435). The regression report (`plan-regression.md`) lists options before and after room minimums became hard: 182 options (153 with a hard finding) before, 131 (0) after; cases with a valid option 23 before, 59 after (D-BF-0437).

## 2.7t Design context and locks (BF-070)

`packages/design/src/plan/`: `refs.ts`, `locks.ts`, `design-history.ts`, `tool-step.ts`, `conversation/context.ts`, `display-units.ts`, and `summarisePlan` in `summary.ts`. Pure. Contracts 0.76.0 (`Lock`, `LockZone`, `RoomRef`, `DesignContext` in `plan-requirements.ts` and `plan-ai.ts`). Specs `07` section 3, `08` sections 1, 3 and 5, `11` section 2.

- **One resolver** (`resolveRoomRef`, D-BF-0707): a `RoomRef` (`{ id }`, `{ type }`, `{ name }`, `{ selected: true }`, `{ towards: front|back|left|right, type? }`) becomes one room, a question listing the matches ("Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?"), or a plain "I could not find a room called Study.". "Bedroom" includes the master and children's bedrooms. Front is the top of the drawing (the side `facing` names); without a facing the answer is "Which way does the front of the house face?". Locks, BF-071's commands and BF-072's reader use only this resolver.
- **Locks** (D-BF-0701, D-BF-0708): `room` (same floor and type, outline corners within 1 mm, nothing new built inside it), `room_size` (width and depth within 10 mm; may move), `outer_walls` (every floor's outside outline unchanged within 1 mm; doors and windows may change), `plot` (plot and site unchanged; `set_plot`, `clear_plot` and site commands refused, `set_north` allowed). Tolerances are estimates. A room lock stores the room id, type, compass zone and floor, never a coordinate. `checkLocks(before, after, locks)` returns breaches in plain words; `lockNotices` reports a kept room that is no longer in the plan without blocking. `checkLocksAcrossRegenerate` matches a room lock on a new option by type, floor and zone (or the only room of the type when the zone is unknown) and returns the locks rebound to the new ids.
- **Design history** (D-BF-0700, D-BF-0703): entries hold `{ plan, locks }`, limit `PLAN_HISTORY_LIMIT` (100). `runDesign(h, { commands, lock_changes })` applies the commands to a copy, checks the locks active before the step, and refuses the whole step on any breach (history unchanged). Lock changes apply after that check. Engine errors come back as `{ ok: false, error }` in words.
- **Lock tools** (D-BF-0702): `add_lock` and `remove_lock` are in the closed tool list but are not offered to a model yet (the stored `p2` schema leaves them out). `planToolStep` returns `{ commands, lock_changes }`; lock tools give lock changes only, and `planToolCommands` refuses them (the API path never turns one into a plan edit). `remove_lock` is always a proposal: "Stop keeping the Pooja room?".
- **Design context** (D-BF-0704, D-BF-0706): `buildDesignContext` fills project id, requirements, locks, active floor, selection (ids and kinds), the plan in short, the last six turns (text up to 500 characters and result kind), units and Vastu mode and preferences, and checks it with the contract. The plan in short gives each room its id, floor, type, name (60 characters), size as width by depth and area in the person's units, compass zone and neighbours: no coordinate, node or wall position. Zones come from `facing` only until BF-191's true north is adopted (D-BF-0705). Phone numbers and emails in turns, wishes, lock quotes and room names become "[removed]". Over 20,000 characters (8,000 summary plus a 12,000 allowance, estimates) the oldest turns go first, then rooms. `designContextText` keeps everything inside the `PLAN_DATA_OPEN` and `PLAN_DATA_CLOSE` fences. A bad plan gives a null summary with `summary_error`, never a throw.
- **Storage** (D-BF-0709): in the browser, locks live only in BF-020's `draft-store.ts` keys: a `locks` field in `tatva.plans.draft.v1` and beside `turns` in `tatva.plans.conversation.v1.<planId>`, parsed lock by lock; they move with the conversation. The editor does not use the design history or the context yet (BF-072, BF-073).
- **Sizes**: BF-011's `feetInches`, `metres`, `roomSize`, `simpleUnits` moved to the engine (`display-units.ts`, plus `areaText`); `apps/web/.../units-display.ts` re-exports them.

## 2.7u Parking, the elders' bedroom and attached bathrooms (BF-044)

`packages/design/src/plan/`: `india/parking.ts`, `parking-fit.ts`, `generate-v2/porch.ts`; changes in `generate.ts` (`roomsForBrief`, `attachOrder`), `generate-v2/` (programme, adjacency, layout, openings, score, zoning, floors, multifloor), `generate-home.ts`, `cannot-fit.ts`, `areas.ts`, `language.ts`, `brief-draft.ts`, `requirements.ts`. Contracts 0.80.0 (`parking_cars`, `attached_baths`). Decisions D-BF-0440 to D-BF-0449.

- **Car porch** (D-BF-0440, D-BF-0441): room key `parking`, sized from HBC 2017 Table 7.4(1) garage (2,750 by 5,400 mm clear; borrowing it for an open porch is a labelled assumption). Generator v2 carves it out of a front corner before the search (both corners tried; on two or three floors, on the ground floor beside the stair hall), so the rooms are laid out round it. Must edge ADJ-11: its road side is a wide `opening` at least the bay width. Out of area fit, compactness and carpet area; in the footprint and coverage.
- **Cannot fit** (D-BF-0446): `generateHome` checks the frontage first (`frontageCheck`: bay plus the narrowest front room plus one outer wall) and answers `too_narrow` with `frontage_mm`, `bay_width_mm`, `needed_mm` and relax suggestions (fewer cars, no parking, a wider plot); a porch over the coverage or FAR cap is BF-042's `rule_cap`. Parking always runs on v2.
- **Elders** (D-BF-0442): the second bedroom (or the only one) is the "Elders' bedroom" on the ground floor; must edge ADJ-13 needs its own bathroom or a common one beside it with doors at most 3,000 mm apart.
- **Attached bathrooms** (D-BF-0444): `attached_baths` attaches exactly that many, master first, then the elders'; absent, the fixed rule is unchanged (asserted).
- **Reader** (D-BF-0447): parking, attached bathrooms and parents downstairs with quotes (`BriefRead.family`); no car count is ever assumed.
- **`parkingFit(plan, cars)`** (D-BF-0448): read-only check of the open space at the road edge; BF-071's `add_parking` will call it.

## 2.7v Durable browser save (BF-080)

`apps/web/src/components/plan-studio/`: `project-db.ts` (a promise wrapper over IndexedDB, no runtime library, D-BF-0800), `store.ts` (same names, now asynchronous), `project-file.ts`, `ProjectFileActions.tsx`, `SaveNotice.tsx`. Contracts 0.78.0 (`PlanProjectFile` in `plan-project-file.ts`). Specs `03` section 9, `05` section 5, `11` sections 3 and 4.

- **Stores** (database `tatva-plans`, version 1, out-of-line keys): `projects` (id to `{ id, name, updated_at, rooms, persisted? }`), `plans` (id to the plan-2 scene), `design` (id to the plan's conversation entry `{ turns, locks? }`, BF-020 and BF-070), `drafts` (`current` to BF-020's draft), `versions` (`[plan id, version id]` to a named version; at most 20), `blobs` (`<plan id>:<level id>` to an uploaded image `{ type, name, bytes }`). No store holds the mode (D-BF-0115). Every call times out after 5 seconds (an estimate) and every read is parsed with the contracts.
- **Which store** (decided once per page load, `openProjectStore`): IndexedDB when it opens; otherwise the pre-BF-080 localStorage store, unchanged, and the private-window note. Writes run in one queue, so a read sees the last write.
- **One-time move** (D-BF-0802): on the first open, every localStorage plan, version list, BF-020 conversation key and BF-020 draft is copied, read back and compared, then `tatva.plans.migrated-idb.v1` is set (`{ at, failed }`). The localStorage copies are kept for one release. A plan that fails stays readable and listed from localStorage and is reported once ("One design could not be moved to the new storage. It is still here, and you can download it."). `tatva.plans.mode.v1` and the other `prefs.ts` keys are not moved. Deleting a design removes its IndexedDB records and its old localStorage copy.
- **Draft store** (D-BF-0806): `conversation/draft-store.ts` keeps its keys and synchronous functions; under IndexedDB they read a copy held in memory (loaded when the store opens) and write through to `drafts` and `design`.
- **Plan images** (D-BF-0807): an uploaded PNG or JPEG is kept as it was chosen; a PDF is kept as the PNG of the page drawn for tracing. Reopening makes a new object URL, revoked when the editor closes. Saving a plan whose level has no underlay drops that level's image; deleting the plan drops all of them. Under the localStorage fallback images are not kept (as before).
- **Persistent storage** (D-BF-0803): `navigator.storage.persist()` is asked once, after the first save, never awaited by a save; the answer is kept as `persisted` on that project's record.
- **Project file** (D-BF-0804): "Download my project" writes `<name>.tatva-project.json`, `{ schema: 'tatva-project-1', plan, requirements, conversation, locks, versions, underlays }`, each image as base64 with its type and name; no mode. "Open a project file" takes it or an older `.tatva-plan.json`, refuses over 40 MB before reading, parses with the contract, checks each image by its first bytes, and always makes a new design with a new id. `requirements` is null for now: BF-021 does not keep requirements per plan after the draft moves.
- **Where the entries are** (D-BF-0808): BF-060's project menu is not built, so both entries are in the editor's Export dialog ("Your project", every width); "Open a project file" is also in "Other ways to start" on the Simple home, and the Advanced home's "Open a Tatva plan file" now takes project files. BF-060 moves them into `ProjectMenu.tsx`.
- **Words** (D-BF-0805): Simple shows "Saving" or "Saved on this device only" at every width, with "What does this mean?" opening "Your design is kept in this browser on this device. Clearing the browser's data deletes it. Download your project to keep a copy."; Advanced keeps "Saved 14:32" with that explanation as its title. Storage full and private windows show the copy-deck notices with "Download my project" (and "See my designs" when full); the change stays on screen.

## 2.7x Bathroom ventilator size (BF-045)

`VENTILATOR` is 600 by 500 mm (0.30 m², HBC 2017 7.4(1) via research/06 RM-06) and `PL-VENT-01` (`plan/ventilation.ts`) also sums a bathroom's outside openings against 0.3 m² with one at least 0.3 m wide (D-BF-0450, D-BF-0451).

## 2.7w Generator v2 as the default (BF-046)

- **Web.** `planGeneratorDefault(env)` (`apps/web/src/components/plan-studio/engine-default.ts`) reads only `PLAN_GENERATOR_V2` and `APP_ENV` on the server; the page passes a boolean to the browser.

| `PLAN_GENERATOR_V2` | `APP_ENV` local, development, test | `APP_ENV` staging, production or unset |
|---|---|---|
| `on` | v2 | v2 |
| `off` | v1 | v1 |
| unset (or unknown, with a warning) | v2 | v1 |

- **Wizard.** `BriefWizard` defaults to v2 and takes BF-011's `mode`. Simple: no engine choice, no engine words, no scores; the cards carry `HONESTY_LABELS.layout`. Advanced: the checkbox is gone; the Layouts step has one quiet link, "Use the simpler layout engine" (v1 through `generateHome`, the same self-check) and "Use the standard layout engine" back; focus returns to the "Your layouts" heading. The engine texts sit in an "About the layout engines" `details` block on the Review step. A throw from `generateHome` shows "Tatva could not make layouts just now. Nothing was changed." with Try again; the brief is kept. A non-rectangle plot is a v1-only limit (`shape_unsupported`) and is not a problem on v2.
- **API.** `planEngineDefault(settingOn, APP_ENV)` (`apps/api/src/modules/plans/plan-engine-default.ts`): the setting on gives v2; off gives v2 on local and test servers and v1 on staging and production. Seed 033 is unchanged.
- **Staging** stays on v1 until the founder asks (SD-15): set `PLAN_GENERATOR_V2=on` on staging web, then, when the API is on, `features.plan_generator_v2` to `{"enabled":true}`.

## 2.7y Option cards and compare (BF-050)

`packages/design/src/plan/options-view.ts` (pure): `optionFacts`, `optionStrengths`, `compareOptions`, `checksStatus`, `vastuSummary`, `optionAlt`, `cannotFitView`, `measureOption`, `OPTION_THRESHOLDS`, `STRENGTH_CANDIDATES`, `CANNOT_FIT_HEADINGS`; `areaAbout` in `display-units.ts` ("about 1,150 sq ft (107 m²)"). `apps/web/src/components/plan-studio/`: `PlanThumb.tsx` (moved from `BriefWizard.tsx`, still re-exported), `options/` (`OptionCards.tsx`, `OptionCard.tsx`, `CompareView.tsx`, `CannotFitCard.tsx`, `options-state.ts`, `copy.ts`, `options.module.css`). Behind `PLAN_STUDIO_SIMPLE=on`; the PS-1 wizard is unchanged.

- **Flow**: "Looks right, make my designs" runs `startDesigns` (BF-032) once in the browser; `ConversationScreen` keeps the answer with the draft (D-BF-0503) and shows the cards in the plan area, or the cannot-fit card. Tatva says "Here are 3 designs for your 3BHK on a 30 by 40 ft plot." in the conversation.
- **Cards** (D-BF-0501, D-BF-0504): thumbnail, one measured strength, bedrooms, built-up area, checks status, the Vastu line when asked, See it larger, Choose. No score, rule id or engine name. Up to three, in `generateHome`'s order, named Design A, B, C by place.
- **Compare**: the drawings side by side (stacked on a phone), then `compareOptions` differences over the thresholds (D-BF-0500), or "These designs differ mainly in where the rooms sit; the sizes are similar."
- **Cannot fit** (D-BF-0505): a heading per cause, one sentence with the engine's numbers in the person's units, the source, relax buttons that change the requirements and run `generateHome` again, Undo, and "Change my answers".
- **Choose**: saves the option as the plan under the draft's id with `savePlan` once, moves the conversation and options to the plan's key, and opens the editor (Simple mode).

## 2.8a Vastu in generation (BF-192)

- **Modes.** `HomeRequirements.vastu_mode` maps to the brief: `follow` is `vastu: true`, `practical` adds `vastu_mode: 'practical'`, `off` is `vastu: false`; `unknown` uses `VASTU_MODE_WHEN_SKIPPED` (`off`, SD-26 fallback A, not decided). `plan/vastu/mode.ts`.
- **Weights.** A `vastu` score component, 25 for follow and 10 for practical (D-BF-1920, kept after tuning, D-BF-1921), present only when an active rule is evaluated. The value is the priority-weighted share met, Partly at half. `PLAN_VASTU_ENGINE` picks the reader (`v1` quadrants by default until BF-180, `v2` grid). Multi-floor: ground floor only, a tenth component.
- **Seeds.** Follow mode: the first quarter of each strategy's samples move Vastu rooms to the band and band end nearest their zone before slicing (D-BF-1922). The seed leaves the Vastu switch out, so the modes sample the same layouts (D-BF-1924).
- **Priority order** (comment in `score.ts`): hard checks remove a layout before scoring and Vastu never re-admits one; locks; the brief's goals; Vastu. A strategy whose Vastu-ranked layouts are all removed is searched again as off (D-BF-1925).
- **Conflicts.** `plan/vastu/conflicts.ts`: up to three per option, reason `hard_check:<rule>`, `lock:<id>`, `size_loss` or `no_space`, up to two alternatives with a computed cost in the person's units (D-BF-1923). Any alternative sets the plan label to "Alternative suggested". Each option carries `vastu_summary` (off: "Not evaluated: you chose not to use Vastu."; no direction: BF-191's `VASTU_NO_DIRECTION_TEXT`).
- **Contracts 0.83.0** (additive): `PlanBrief.vastu_mode`, `PlanVariant.vastu_conflicts` and `vastu_summary`, `PlanVastuScore.mode`, the `vastu` component key, components up to 10.
- **Benchmark.** `plan/benchmark/vastu-group.ts`: every orientation with follow, practical and off on two homes, both engines; hard target "zero hard findings on every option".

## 2.8b Simple workspace (BF-060)

`apps/web/src/components/plan-studio/`: `SimpleWorkspace.tsx`, `SimpleTopBar.tsx` (`SIMPLE_SAVE_TEXT`), `ProjectMenu.tsx`; the checks pill and list are BF-120's (`ChecksPill.tsx`, `ChecksList.tsx`; `ChecksPillLite.tsx` is removed). Behind `PLAN_STUDIO_SIMPLE=on` and the Simple mode; Advanced and the switch off are the PS-1 editor, unchanged.

- **How it wraps the editor** (D-BF-0600): `Editor` keeps the one plan history, the selection, the canvas and the save status; in Simple mode it returns `SimpleWorkspace` with `doc`, `plan`, `run`, `undo`, `redo`, `history`, `selection`, `units`, the save words, the canvas node and its hints. Neither component holds the mode (D-BF-0115). The editor never unmounts on a switch, so one undo history spans Simple and Advanced.
- **Regions** (at most three): the top bar (name, save status, Undo, Redo, 2D or 3D, Get drawings, Project, Advanced editing); the plan (checks pill top-left, rooms labelled with name and width by depth in the person's units, "Read my plan as a list", zoom); the conversation (panel 400 px from 1200 px, a closed drawer with "Talk to Tatva" from 768 px, the bottom sheet at peek below). No left or right panel.
- **Hidden in Simple** (D-BF-0601): drawing tools and the bottom toolbar, the left panel and tabs, the inspector, the status ladder badge, Isometric, Walk, mm and ft, Shortcuts, "Plan as a list" in the top bar, Render and Share. Single-key tool shortcuts do nothing (BF-011).
- **Units** (D-BF-0603): the requirements the plan was made from now move with its conversation (`moveDraftToPlan`, `readPlanRequirements` in `draft-store.ts`); their units are used, else feet and inches unless the plan is metric. The engine stays in millimetres.
- **Room sizes** (D-BF-0604): Simple labels show "12 ft x 14 ft" (bounding size) in place of the area; the per-plan automatic room size choice (DS-029) is not written.
- **Checks pill** (D-BF-0602, replaced by BF-120): see 2.7z "Checks in plain words".
- **Project menu** (D-BF-0601): Rename, Download my project, Open a project file (BF-080's two, moved out of the Export dialog in Simple), Start a new design (asks first, then Home). Entries are a prop.

## 2.8c Simple workspace on a phone (BF-062)

`apps/web/src/components/plan-studio/`: `SimpleWorkspace.tsx`, `SimpleTopBar.tsx` (`compactMenu`), `SimpleMenu.tsx` (new), `touch.ts` (Simple helpers), `canvas/label-crowding.ts` (new), `conversation/Conversation.tsx` (additive props). Under 768 px only (the conversation's `sheet` layout); at 768 px and wider the BF-060 workspace is unchanged. SD-27 is not decided, so the phone journey "works on phones, in preview".

- **One sheet, compact bar** (D-BF-0620): the top bar keeps the name (ellipsis; the full name is the field's value), Undo and "Menu". `SimpleMenu` is a full-width sheet with a plain list of buttons (not an ARIA menu): Redo, 2D and 3D, Get drawings, Read my plan as a list, Rename, Download my project, Open a project file, Start a new design, Advanced editing; Escape, a press outside or a choice closes it and focus returns to "Menu". The conversation sheet is the region "Conversation with Tatva"; at peek it shows Tatva's last line and the input; its handle is the "Show more" (or, at full, "Show less") button as well as a drag target. The plan ends at the measured peek (`--ws-peek`); zoom buttons sit at its bottom-right and move up with the sheet (`--ws-sheet-over`).
- **Selected thing**: the canvas's own description of the one selected room, door or window shows at the top of the sheet, which rises from peek to half and goes back on clear. BF-061's `SelectedThingCard` takes this slot when it lands.
- **Touch in Simple** (D-BF-0620, D-BF-0622; `Canvas2D` `simpleTouch`): one finger pans (`panView`), never draws a wall or drags a room; two fingers pinch about their midpoint (`pinchView`); a tap selects a room, door or window (`simpleTapTarget`) or clears on anything else; a long press does nothing extra (the browser's own context menu after a finger is ignored); a double tap zooms in one step about the tap (`zoomAboutPoint`). Mouse and pen keep the BF-060 behaviour; Advanced keeps DS-030.
- **Labels** (D-BF-0623; `crowdedSizes`): on a phone, sizes hide where labels would not fit or would overlap, and return when zoomed in.
- **Advanced on a phone** (D-BF-0621): a note asks first.
- **Text**: 17 px body text in the workspace and the conversation input under 768 px, so iOS Safari does not zoom on focus. Keyboard and safe-area polish is BF-150.

## 2.8d Checks in plain words (BF-120)

`packages/design/src/plan/checks-view.ts` (pure, no second validation pass): `checksView(scene, findings, opts)` returns `{ empty, overall, counts, cards, not_checked }` from the findings `validatePlan` already raised. `apps/web/src/components/plan-studio/`: `ChecksPill.tsx`, `ChecksList.tsx`, `FindingCard.tsx`; `Canvas2D` takes `highlight`. Simple mode only; the Advanced Checks panel is unchanged.

- **Four statuses** (D-BF-1200): error is Important issue, warning is Needs attention, info is Needs attention only for the ids in `INFO_ACT_ON` (D-BF-1201), else a note under Looks good. Overall is the worst present: Important issue, Needs attention, Not checked, Looks good. Each status is a word, an icon and a colour (`ok`, `warn`, `err`, `info` tokens).
- **Not checked** comes from the view: no site set (copy deck `finding.setback.*`); Vastu asked for with neither facing nor north ("Where north is is not known, so Vastu was not checked."); a check family whose catalogue entry should carry a source and has none; each room not closed by walls ("This room could not be checked. Check its walls.").
- **Cards**: plain title and next step per rule id (`PLAIN_RULE_WORDS`, every catalogue id, tested), where (element and floor names), why (catalogue, or `PLAIN_WHY` where the catalogue uses an engine word), rule and source (`PLAIN_RULE_NAME` or the catalogue title, with `plainSource`: the document, edition, clause and read date without Tatva's internal paths and row ids), "Source checked" or "Source not yet checked" (none for geometry), "Show on plan", "Why?" (the DS-046 panel, rule id hidden), the reader label "From Tatva's rule table" and the screening line. An unknown rule id gets "Tatva found something to look at here." and `NO_EXPLANATION_TEXT`.
- **Word guard** (D-BF-1202): tests fail on approval, compliance, guarantee, certification or legal words in `checks-view.ts` and the three components; the exact screening line is allowed. No card shows a rule id or a `06` section 6 engine word; numbers trace to the finding, the catalogue or the plan.
- **Show on plan**: closes the list (on a phone the sheet drops to peek), switches to the finding's floor, selects and outlines the elements and pans them into view; announces "Shown on the plan: {name}."
- **Status ladder**: not shown anywhere in Simple; the Advanced badge and Status tab are unchanged.

## 2.8e Regenerate with locks and preferences (BF-051)

`@tatva/design` `plan/regenerate.ts`: `regenerateHome(context, request)`, where `context` is `{ requirements, plan, locks, brief?, site? }` (BF-070's `DesignContext` requirements and locks, plus the current plan scene, which `DesignContext` does not carry) and `request` the contract's `regenerate` arguments (contracts 0.84.0: `keep` lock ids, `prefer` up to three of `bigger_living`, `more_storage`, `bedroom_privacy`, `lower_cost`, `more_light`, `vastu`, optional `variation` 1 to 50, optional `quote`). It runs `generateHome` (v2) again; nothing edits the current plan.

| Preference | Engine mapping (no new rule) |
|---|---|
| `bigger_living` | adds the `large_living` priority to the brief |
| `more_storage` | adds the `storage` priority |
| `bedroom_privacy` | ranks by bedrooms whose doors open off a passage or foyer and none off the living room (`privateBedrooms`, from the plan's openings), then the score |
| `more_light` | ranks by the daylight score component, then the score |
| `lower_cost` | caps the footprint at the smaller of the plot's allowed footprint and the programme's room targets times 1.25 (+0.1 per further try), ranks by the compactness component, drops options not smaller than the current design, and says the saving in built-up area |
| `vastu` | `vastu: true` on the brief (BF-192 not merged; the note says Vastu only breaks ties for now) |

Generator changes are additive and inert without the new options: `GenerateV2Options` and `GenerateMFOptions` take `variation` (folded into `seedFor` and `seedOf` only when above 0, so output without it is byte-identical; the committed benchmark passes unchanged), `keepOutline` (an `outer_walls` lock: `makeFrame`'s new `FrameOverride.outline` uses the current plan's outer outline as the frame, never shrunk; over the plot cap it is refused) and `footprintCapMm2` (`lower_cost`). One press tries up to three seeds (`variation * 3 + k`) until three new designs keep every lock; options are de-duplicated by layout, the current design's own layout is dropped, and the new set is re-keyed A, B, C.

Locks: every option is checked with `checkLocksAcrossRegenerate` (room locks by type, floor and zone); a breaking option is dropped and counted per lock. With nothing left, the answer is `blocked` with the lock that blocked the most and a sentence naming it with the preferences ("No new layout keeps the outside walls where they are and adds a bigger living room. You could let the outside walls change."). An unknown lock id is refused; a room lock whose room is not in the plan returns a question. Choosing an option stores its `rebound` locks (new room ids).

Reader: `plan/conversation/read-regenerate.ts` (`readRegenerate`), used by the web `interpret.ts` only when designs are on screen (`ConversationContext.designs`), so before designs "a bigger living room" stays a requirement. "Make the living room bigger" is an edit (BF-072): not understood, with the suggestion "Show designs with a bigger living room".

Web (`PLAN_STUDIO_SIMPLE=on`): `PS/options/RegenerateBar.tsx` (four chips as toggle buttons, "Show me other designs", "Kept: ..."), `PS/options/RegeneratePanel.tsx` under the plan in the Simple editor (current design first via `OptionCards`' new `current` prop, per-card "What changed", versions saved before a run and on choose, the editor's history makes the choice one undoable step and the panel restores the old locks on Undo), and the bar under the conversation input on the option cards screen (`Conversation`'s new `belowComposer` and `onCommands`). State `{ variation, prefer, lastResult }` is kept with the conversation in `draft-store.ts` (draft and plan key, which now also carries the requirements), cleared when the requirements change. Decisions D-BF-0510 to D-BF-0519.

## 2.8f Room tools (BF-071)

`@tatva/contracts` 0.85.0 adds eight tools to the closed list (`plan-ai.ts`), each `.strict()`, rooms by `RoomRef` only (id, `{ type }`, `{ name }`, `{ selected: true }`, `{ towards, type? }`), no coordinate key: `add_room { type, size?: { width, depth }, near: RoomRef | PlanZone, level? }`, `remove_room { room, merge_into? }`, `move_room { room, to: PlanZone | { next_to } | { towards: PlanDirection } }`, `resize_room_by { room, side: PlanSide | 'both', change, by }`, `add_bathroom_to { room }`, `set_kitchen_open { open, quote }`, `add_parking { cars: 1 | 2, quote }` and `set_room_finish { room, surface, material_id }`. `PlanZone` is `ne`, `se`, `sw`, `nw`, `centre`; `PlanDirection` adds `front`, `back`, `left`, `right` to the compass. They are left out of the stored `p2` schema (no seed) until BF-110 offers them to a model; the `plan_edit` hook now also checks the quotes in `by` and `size.width`, `size.depth`.

`@tatva/design` `plan/room-ops.ts` (`roomOpCommands`) turns each into existing engine commands, so one call is one undo step:

| Tool | Engine commands | How (D-BF-0714) |
|---|---|---|
| `add_room` | `add_rect_room`, `move_room_anchor`, `add_opening` (or `add_room` for an open area) | stated size, else the room table's target (`targetSize`: the clear size meets the target area and minimum width, plus one inner wall, on a 50 mm grid; marked `ai_estimate`). Tries an open area first, then the target room's neighbours largest first, then the target room; for a zone or a direction, the rooms there largest first. Corners before full-side strips; the first candidate that applies, adds no hard finding, keeps every room that shrinks at or above its minimum and breaks no lock wins. A door to the named room. |
| `remove_room` | `split_wall`, `remove_wall`, `remove_room` | joins `merge_into`, else the neighbour sharing the longest wall; equal lengths give a question; no neighbour leaves an open area. Only the shared wall pieces are removed (a longer wall is split first). |
| `move_room` | `swap_rooms`, or a re-slice (`add_rect_room` and the rest, then `remove_room`'s commands) | swaps with a room there whose area is within 10 per cent, else places the room there at its own width and depth and joins the old space to a neighbour; the area must stay within 10 per cent. A kept room never moves. |
| `resize_room_by` | `move_room_side` | one side by the stated length, or `both`: east and west, half each (D-BF-0712). |
| `add_bathroom_to` | `add_rect_room`, `move_room_anchor`, `add_opening` | the room table's attached bathroom size, in a corner of the room (outside walls first), else of a neighbour, with a door to the room. |
| `set_kitchen_open` | `remove_opening`, `add_opening` | a wide opening across the shared wall (less 100 mm at each end, up to 6,000 mm), not a removed wall (D-BF-0717); closing removes it and adds a door when none is left. |
| `add_parking` | `add_rect_room`, `add_opening` | BF-044's `parkingFit`; when it fits, a porch of `porchCellSize` against the house, inside the setbacks, lined up with a house corner close by, with a wide road-side opening; when not, `parkingFit`'s reason and numbers (D-BF-0716). |
| `set_room_finish` | `update_room` (new optional `finishes`) | one room's floor or wall from `PLAN_MATERIALS` for that surface; the plan `style` and other rooms stay (D-BF-0715). |

Validation order (`checkToolStep` in `plan/tool-step.ts`, spec `08` section 5; the first failing step stops the chain with its `stage`): schema; references (BF-070's `resolveRoomRef`, the only resolver) and quoted numbers; locks; geometry on a copy (the commands apply, `trustChanged`, closed rooms stay closed, no new `PL-SITE-01`, rooms that shrink stay at or above their minimum: the regulation rule when there is one, else the room table); hard checks (the BF-042 class); measured lengths (a wall the person gave, `user`, or measured on site moved without `confirm_measured`); then the proposal. `planToolCommands` (the DS-045 path) refuses the room tools, so they always run through the order.

Proposal (`buildProposal`, new optional `ProposalOptions`): `tradeoffs` (what else moves, in the person's units: "Passage becomes 1 ft narrower.", a shape change by area, a removed room; the change's own room left out), `locks_checked` (lock labels), `blocked_reason` (`lock`, `new_important_issue`, `measured_length`; D-BF-0713) beside the `apply_blocked` sentence, and `measured_lengths` for BF-073's confirm control. The PS-1 reader's proposals are unchanged apart from `tradeoffs` and an empty `locks_checked`: the lock and measured-length blocks apply only when the caller passes them. Decisions D-BF-0710 to D-BF-0717.

## 2.8g Which rules are used (BF-121)

The checks list starts with "Rules used for these checks" (`RuleSetCard.tsx`), after the screening line and above the cards. `ruleSetsInUse(scene, requirements, { today })` in `packages/design/src/plan/rule-set-view.ts` lists, in order:

- **Plot limits.** The site's chosen rule set: national guidance (Model Building Bye-Laws 2016, "a national model, not your city's own rules"), a city set ("{title}, {edition}, read {date}"), or "your numbers, typed in plot setup". National guidance has no verified setback rows, so its open space at the plot edges is always the person's numbers and gets its own line. With no plot set up, the line names the set that would be used (a matched city set, else national) and says it was not used. A city id Tatva does not ship falls back to the national line with "Source not yet checked".
- **Room sizes.** "Haryana Building Code 2017. Used for every city until Tatva has checked rules for yours." (D-BF-1210). A city's own room minimums replace it only when `CITY_ROOM_OVERRIDES` has rows for the plan's city (none today).

Each line carries "Source checked" or "Source not yet checked" (not for the person's numbers) and, when the set's `review_due` is past, "These rules are due to be checked again." (as PL-SITE-06). On a phone the card folds to "Rules: national guidance" with "Show details". The Advanced site panel shows the same lines, read-only.

**Not checked.** BF-120's site item (no plot) carries "Rules that will be used: ..." instead of a second item. With a plot, each plot limit with no rule in the set in use (`missingSiteRules`) is listed once.

**The city.** `HomeRequirements.city` (contracts 0.86.0) is the city as typed, plain text, at most 60 characters, with a quote. The reader fills it from a fixed list of names ("in Gurgaon", "Pune mein"); otherwise the optional question "Which city is your plot in?" comes once after the essential questions (with "Type the city", "I'm not sure" and "Skip"), never for a flat, never using one of the four essential questions, and "Make my designs" stays offered while it is open. The engine alone sets `city_rule_set_id`, through `CITY_RULE_SET_ALIASES` (exact match after normalising; no fuzzy guess; an alias under two sets is a test failure; D-BF-1211). The alias table and `CITY_RULE_SETS` are empty until SD-03 is decided and a city's rows are verified, so every city today gets "We do not have checked rules for {city} yet, so we use the national guidance. Your local authority has the final word."

## 2.8h Talking to change the design (BF-072)

In the Simple workspace a person changes the design by typing. Every turn goes to the one interpreter, `ruleInterpretNow` in `PS/conversation/interpret.ts`, in a fixed order (D-BF-0726): BF-051's regenerate phrases ("show me another design", "keep the pooja room and show me others"), then the edit reader `interpretEdit` (`@tatva/design` `plan/conversation/interpret-edit.ts`, D-BF-0720), then BF-021's requirement patterns; the first result that is not `not_understood` wins, and a refusal from the edit reader is never overridden. The result is always the shared `InterpretResult` with `reader: 'rule'`; no model is called.

What the reader understands (English, Hinglish in Latin script, and Hindi where the brief reader already has the words): the BF-071 room tools (`add_room`, `remove_room`, `move_room`, `resize_room_by`, `add_bathroom_to`, `set_kitchen_open`), BF-070's `add_lock` and `remove_lock` ("keep the pooja room", "don't change the outside walls", "keep bedroom 2 the same size", "pooja room mat badlo", "you can move the pooja room now"), and the PS-1 technical forms through `parsePlanEdit` (rename, room type, window, door, wall height, finish, facing, percent), turned into their tools. Lengths are always quoted from the person's words (`findStatedLength`; a room name such as "Bedroom 2" is never read as a number).

References (D-BF-0721): "this room", "this one", "is room", "yeh room" are the one selected room, else the question "Which room do you mean? Tap it on the plan or say its name."; a type or a name goes through BF-070's `resolveRoomRef` (no second resolver; `findRoom` stays for the Advanced panel), and two matches give a question listing them; "it", "that", "same room", "use", "ise" are the room changed most recently. Memory (`plan/conversation/memory.ts`) keeps the last six turns (words, result kind, rooms touched, applied or not): "it" is the latest applied change's room, else the latest proposed one, else Tatva asks; a room that is gone is asked about too. A question Tatva asks keeps what it was about, so a tapped chip ("2 ft", "Bedroom 2", "Next to Kitchen") finishes that change on the room the question named, even if the selection changed.

No guessing: a size word with no number ("make the living room larger", "thoda bada") asks "By how much? 1 ft, 2 ft, or type a size." (metric: "300 mm, 600 mm, or type a size"); the chips are Tatva presets, labelled as such in D-BF-0722, and the chip's words become the quote. A new room with no place asks where it should go. Refusals (`plan/conversation/refusals.ts`, D-BF-0724): structural sizing (`structural`), approval (`legal_approval`), guarantees (`guarantee`) and steering attempts (`injection`, the DS-043 pattern copied plus Hindi and Hinglish forms; the API evaluation checks the copy covers `INJECTION_RE`). Not understood: "I could not understand that yet" with two or three chips from `plan/conversation/suggest.ts` (beginner sentences in the person's units, chosen by shared words) and "Use Advanced editing". "Why" questions are answered from the rule table and labelled "From Tatva's rule table".

Web: `PS/conversation/workspace-edits.tsx` (`useWorkspaceEdits`) gives `SimpleWorkspace` the interpreter with the design context (whole plan, selected rooms, active floor, locks from `draft-store.ts`, units, memory). A `commands` result is previewed through BF-071's `checkToolStep` (locks, geometry, hard checks, trade-offs, why Apply is off) and shown as a card under the messages with Apply and Discard and the label. Apply puts the previewed plan in the editor's history as one undo step (`onReplacePlan`, checked again if the plan changed since) and writes lock changes to `draft-store.ts`; nothing changes before Apply. A request for new designs runs "Show me other designs" (`RegeneratePanel`'s new `request` prop, which reads the locks as stored at that moment), so typing "show me another design" in the workspace now works. `PS/Editor.tsx` and `PS/store.ts` are unchanged. The Advanced panel's and the describe step's reader notes are now the exact `HONESTY_LABELS.ruleReader` (D-BF-0725), so Simple and Advanced say the same thing. Evaluation: `apps/api/test/ai/eval/plan-edit-v2.json` (D-BF-0723; `docs/ai/plan-eval.md`). Decisions D-BF-0720 to D-BF-0726.

## 2.8i Selected-thing card (BF-061)

In the simple workspace, one selected room, door or window shows a small card (`SelectedThingCard.tsx`); nothing, or several things, shows none. `selected-actions.ts` (`actionsFor(plan, item, units)`, pure) lists its actions; each is a change builder, a list of choices, "Type a size", or "Explain this room". Rooms: Make bigger and Make smaller (`resize_room_by`, `side: 'both'`, the chip label as the quote: 1 ft and 2 ft, or 300 mm and 600 mm, Tatva presets, D-BF-0611), Change shape (Wider tries east then west, Deeper south then north, one side; "Rooms stay rectangular for now."), Change this room's finish (BF-071's per-room `set_room_finish`, floor materials from `PLAN_MATERIALS` only, D-BF-0615), Explain this room. "Add furniture" shows once the engine's `add_furniture` command (BF-090) or a `place_furniture` tool exists, and only while `PLAN_STUDIO_FURNITURE` is on (D-BF-0614, D-BF-0906; see 2.8l). Doors: Move (Slide left or right by one step, `update_opening` `offset_mm`, clamped to the wall, D-BF-0612), Change direction (flips `side`), Change width (the engine's `DOOR_WIDTH` values only), Remove. Windows: Move, Make wider, Make narrower (one step, between 600 mm and 6,000 mm and inside the wall, D-BF-0613), Remove.

One path through the proposal (D-BF-0610): the choice is added to the plan's conversation as the person's turn ("You chose: make Bedroom 2 bigger by 1 ft"); a room change goes through BF-071's `checkToolStep` (references, quotes, locks from `draft-store`, geometry, hard checks, measured lengths), a door or window change through `buildProposal` with the same lock, hard-check and measured-length options (a measured or calibrated opening is held too). The card shows the preview (what changes, checks by their BF-120 plain title, the blocked reason first with Apply off) with Apply and Cancel; Tatva's reply is a plain turn with no honesty label, because no words were read. Nothing changes until Apply, which runs the commands through `Editor`'s `run` as one history step. "Explain this room" calls `explainRoom` in `plan/explain.ts` (name, size, compass zone or "Direction not known", neighbours, one line per finding from `explainFinding`, each line guarded by `untracedNumbers` and `inventedSourceWords`), labelled "From Tatva's rule table". From 768 px the card floats beside the selected thing on the side with more room, below the checks pill (else the plan's top-right), positioned by CSS variables and re-measured when the drawing's `viewBox` changes; under 768 px it fills BF-062's slot at the top of the sheet (`placement="sheet"`). Selecting says "{name} selected. {n} actions." through the editor's live region; focus stays on the plan. Escape or Close clears the selection.

## 2.8j Change preview and saving (BF-073)

**One preview (D-BF-0730).** `PS/ChangePreview.tsx` is the only change preview: the Simple conversation (`workspace-edits.tsx`), the selected-thing card and the Advanced assistant panel all render it, so a change reads the same in both modes. In order: the one-line summary (the engine's proposal summary) and the room's size before and after; "What else moves" (the proposal's `tradeoffs`); "Checks" as plain lines "New: ..." and "Fixed: ..." (BF-120 plain titles, never engine messages; info findings left out); "Keeps: ..." (the locks the change was checked against); then, when Apply is off, "Cannot apply this change" and the reason above the buttons; then Apply (the one primary button) and Cancel. The canvas shows the touched rooms' after-state outlines while the preview is open (`proposalOutline`, now also in Simple), fading in over the hover duration and not at all with reduced motion; Apply and Cancel clear them.

**Held changes.** A lock (`blocked_reason: 'lock'`, or a lock stage in `checkToolStep` before a proposal exists) offers "Stop keeping {thing}" (the lock is found by re-checking with each lock left out), which opens the `remove_lock` proposal as its own preview. A new Important issue offers "Ask for a different change" (the preview closes and the message box takes focus). A measured length shows BF-071's sentence and the box "Yes, change the length I gave"; ticking it checks the same change again with `confirm_measured`, which turns Apply on; the walls keep source `user`, and on Apply the person's turn "Yes, change the length I gave" is written to the conversation through `draft-store.ts` (D-BF-0732).

**Design history in the editor (D-BF-0731).** `PS/Editor.tsx` keeps BF-070's `DesignHistory` (each entry the plan AND its locks), started from the plan and the locks in `draft-store.ts`. `PS/design-steps.ts` keeps the editor's old call shapes on top of `runDesign`: `runPlanStep` (every canvas, inspector, keyboard and assistant edit), `amendPlanStep` (a held arrow key), `pushDesign` (duplicate, kept dimensions, found walls, a restored version, a chosen design with its rebound locks) and `runDesignStep` (one checked change: plan commands and lock changes together). Every direct edit in Simple or Advanced is checked against the locks; a refused edit leaves the history unchanged and shows the breach sentence in the hint line. Undo and Redo (top bar, keyboard, the toast) restore plan and locks together. `RegeneratePanel` takes the locks from the history and a chosen design's rebound locks go into the same entry.

**Save queue.** `PS/save-queue.ts` `createSaveQueue(store).saveProject(id, { plan, locks?, turns? })` returns a promise of `SaveResult`; one save is in flight and only the latest state waits behind it (a replaced state is never written; its caller gets the newer result). `DEVICE_STORE` writes the plan with `savePlan` (BF-080's IndexedDB store or the localStorage fallback) and locks and turns through `draft-store.ts`, the one store of turns and locks (D-BF-0733); a later project file replaces the store, not the queue. The editor saves the present history entry: 500 ms after an edit, and at once after an applied change (`applyDesignStep`), which returns the save's promise.

**Failure rules.** After Apply the conversation shows "Saving your change" and Send waits until the save settles. A failed save keeps the change on screen and in history: the status says "Not saved yet. Retry", a notice under the top bar has Retry (the queue writes the latest state again), the conversation says "Your change is kept on screen but not saved yet.", and leaving the page asks first (`beforeunload`, only while unsaved). Storage full shows its reason with Retry; a browser that does not allow saving at all says "This browser does not allow saving. Download your design to keep it." with "Get drawings". If reading or checking throws, the plan is unchanged and the conversation says "Something went wrong reading that. Your design is unchanged. Try again." with Try again (the same words). Each applied change shows `UndoToast` ("Changed: {summary}." with Undo) for 8 seconds (D-BF-0734), paused while hovered or focused, at the plan's bottom (above the phone sheet), as a `status` region. Each of these is said in the editor's live region. A design chosen from the option cards is saved before it opens; one the store refuses as invalid is not opened and the person is told (D-BF-0736). Decisions D-BF-0730 to D-BF-0736.

## 2.8k Vastu in the conversation and the checks (BF-193)

- **Question.** BF-031's planner (`plan/conversation/questions.ts`) now asks the Vastu question once, after the essentials and before the facing: "Would you like us to consider traditional Indian Vastu principles while designing your home?" with "Yes, follow my Vastu preferences", "Consider Vastu where practical", "No, design based on my other preferences" and "I'm not sure". A first sentence that names Vastu sets the mode with its quote ("as per Vastu", "follow Vastu", "vastu ke hisaab se", "वास्तु के अनुसार" give follow; "Vastu if possible", "some Vastu" give practical; "no Vastu", "without Vastu" give off; a bare "Vastu" gives follow) and the question is not asked. SD-26 is open: "I'm not sure" leaves the mode `unknown`, which `VASTU_MODE_WHEN_SKIPPED` (BF-192) reads as off, and the screen says "Vastu is off for now. You can turn it on at any time." (D-BF-1931).
- **Front and north, separately.** The facing is asked only for follow or practical. North comes after it: "Do you know where north is?" with "Show me on a compass" (opens `CompassPicker`), "Use my front direction" (stores `north.source = same_as_facing_assumed`, which the engine reads as assumed; the screen says "We have taken north from your front direction. Set north on the compass for a more exact check.") and "I'm not sure". "I have a site plan" opens the upload journey. Tatva never reads north from an image or the drawing's top edge.
- **Budget (D-BF-1930).** The Vastu, facing and north questions count against the four-question cap. BF-121's optional city question (2.8g) still comes after them, last, and does not count against the cap; it is asked only while the cap is not reached. A question the cap leaves out shows as a chip line under the understanding card (`VastuQuestion.tsx`): "Vastu: not chosen yet" with the three answers, and "Set the front direction" with the four sides. A chip is the person's answer ("You said") and joins `asked`.
- **Compass (D-BF-1934).** A circle with the plot outline (the top of the circle is the top of the drawing) and a north needle turned by dragging, the arrow keys (1 degree, Shift for 15) or typed degrees (0 to under 360). It is a WAI-ARIA slider whose value text is "North at 30 degrees", with the bearing in words beside it. In the workspace "Use this direction" dispatches `set_north` (`source: 'user'`) as one undo step; before a plan exists it sets the requirement's north.
- **Checks (D-BF-1932, D-BF-1933).** `checksView(scene, findings, { separateVastu: true })` leaves Vastu findings and the "Vastu was not checked" item out of the building checks, so the pill's count never includes Vastu. `vastuSectionView` (`plan/vastu/view.ts`) builds the "Vastu preferences" section from engine v2's `evaluateVastu`: the plan label as a pill, "Vastu is a tradition, not a building rule. This is not a certificate.", one `VastuCard` per evaluated rule (what was checked, what was found with the zone and share, the recommendation, "Tradition used: {name}", each source with its edition, the status word with an icon and colour, the BF-192 alternative as text) and the rest under "Not evaluated" with the reason (`VASTU_NO_DIRECTION_TEXT` when no direction is known). "Show me this alternative" stays absent until BF-194. States: not chosen or off (one line and "Turn on Vastu"), loading, error ("Vastu check could not run. Your design is unchanged. Try again."), ready.
- **Advanced (D-BF-1935, D-BF-1936).** The Checks tab adds the section and `VastuSettings`: "Tradition used" (one choice, disabled with "More traditions after Tatva chooses its sources" until SD-13), a switch per default rule (writes `vastu_preferences` through the new engine command `set_vastu` on the brief), the "Proposed, not yet in use" list (read-only, `proposedVastuRules()`), and "Show Vastu zones on the plan" (off by default, unavailable without a direction). `canvas/VastuZoneLayer.tsx` draws BF-191's `zoneGrid` turned to north with words and a north arrow (token colours). A Vastu card's "Show on plan" outlines the room and its zone cell. "Plan as a list" lists each room's zone in words ("Kitchen, south-east").
- **Refusal.** A question about what Vastu will bring (wealth, health, luck, a promise) gets the `guarantee` refusal: "Tatva cannot promise any result from Vastu. It can show how your design matches the Vastu preferences you chose."
- **Wizard.** The PS-1 wizard's Vastu checkbox is follow or off and stays usable without a facing; the line says "Not evaluated until you set a direction".
- **Events.** The studio records no `plan_*` events, so none were added.

## 2.8l Generic furniture (BF-090)

Behind `PLAN_STUDIO_FURNITURE=on` (off on staging; SD-28 is not decided, so nothing is shown to members). The section is numbered after the highest on the integration branch (2.8k).

**Data.** `@tatva/contracts` 0.89.0: `PlanFurniture.item.kind` gains `generic` and `PlanFurnitureSizeSource` gains `generic_standard` (D-BF-0900); older files parse unchanged and an unknown kind is refused. `@tatva/design` `plan/furniture/generic.ts`: `GENERIC_FURNITURE`, 30 pieces (beds, sofas, dining sets, wardrobes, kitchen base run, appliance spaces, pooja unit and the rest), each with `key`, `category`, `label`, `room_types`, `width_mm`, `depth_mm`, `height_mm`, `front_access` and a `FigureBasis`. Three sizes cite the NKBA Kitchen Planning Guidelines (`nkba-kpg`, Guidelines 9a and 25, read again 16 Nov 2026): the four- and six-seat dining widths (610 mm a diner, 762 mm table height) and the kitchen counter depth (610 mm). The other 27 are `tatva-assumption` with a reason and show "Tatva standard size, estimate". Every piece shows "Generic, not a real product". The room designer's demo templates are not reused.

**Commands** (`plan/furniture/commands.ts`, part of `PlanCommand`, so each is one undo step and the furniture layer lock applies): `add_furniture { key, room_id, id?, at? }`, `move_furniture { id, to? | by? }`, `rotate_furniture { id, rotation_deg: 0 | 90 | 180 | 270 }`, `remove_furniture { id }`, `set_furniture_lock { id, locked }`. Only a furniture lock refuses: the piece's own `locked` flag ("This piece is locked. Unlock it first."); BF-070 has no furniture lock kind and a room lock never blocks furniture (D-BF-0904). `placeFurniture` puts a piece against the longest free axis-aligned wall of the room, back to the wall, at the first 50 mm step where it is inside the room and clear of other pieces and door sweeps; otherwise `FurnitureCommandError` with reason `no_space`, `no_room` or `locked` and the plan unchanged. A move or turn may not take a piece that was inside a room through a wall; a turn slides the piece back inside first (D-BF-0905). One selected piece answers the arrow keys, the quarter-turn keys and Delete through `moveSelectionCommand`, `rotateSelectionCommand` and `deleteCommands` (selection kind `furniture`).

**Checks** (`plan/furniture/clearance.ts`, wired into `validatePlan` per level; all warnings, D-BF-0901): `PL-FURN-01` two pieces overlap, `PL-FURN-02` a piece crosses a wall or leaves its room (or is in no room), `PL-FURN-03` a piece in a hinged door's sweep (all geometric), and `PL-FURN-04` walking space shorter than the rule (assumption, the rule's own source on the finding). Clearance values come only from `DEFAULT_RULES` in `rules.ts`: BED-01 sides and BED-02 foot, WRD-01 hinged doors, WRD-03 sliding doors, WRD-02 drawers on dressers and wardrobes, LIV-01 sofa to coffee table, H5-PATH in front of seats (both long sides of a dining set). The four ids are in `PLAN_RULE_CATALOGUE` and `PLAIN_RULE_WORDS`. The bill of quantities lists a generic piece as "{label} (Generic)".

**Screens.** `FurniturePicker.tsx` ("Add furniture to {room}", the note, pieces for the room type then "Other pieces", no search box, each with size in the person's units, size line and badge; a failure line in the person's units). Advanced: "Add furniture" in the selected-room inspector opens the picker; `FurniturePanels.tsx` shows the selected piece (badge, size, size source, rotation, lock; Move, Turn, Remove). 2D: `canvas/FurnitureLayer.tsx` draws outlines and labels on the furniture layer (visibility and lock respected) and the selected piece's clearance zones as a light hatch; each piece's accessible name is "{label}, generic, {w} by {d}, in {room}". 3D: `furnitureBoxes` gives boxes of true size from the same plan, drawn in a neutral colour with the label on hover or on focus in a small list. The switch is read in `page.tsx` and passed as a prop into a React context (`furniture-flag.tsx`); off, no furniture control renders (D-BF-0902). Simple: BF-061's selected-thing card shows "Add furniture" for a selected room while the switch is on (`actionsFor(..., { furniture })`); it opens the same picker inside the card (beside it on a laptop, in the sheet on a phone) and a placed piece goes through the card's `onApply`, one undo step with "Add furniture: {piece}" as the undo summary (D-BF-0906, applied at int-10).

## 2.8 Switches

| Switch | Where | Default |
|---|---|---|
| `PLAN_STUDIO=on` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (`notFound()` otherwise; `robots` noindex) | off |
| `features.plan_studio` setting | `PlansService.assertOn`; seed 031 | off |
| `features.plan_generator_v2` setting | `PlansService.generate` (engine when none is asked for, `planEngineDefault`); seed 033 | off: v1 on staging and production, v2 on local and test servers (BF-046, D-BF-0463) |
| `features.plan_sheets` setting | `PlanExportsService` (sheets routes) and the J-39 sweep age; seed 036 | off |
| `PLAN_GENERATOR_V2` environment variable (`on`, `off`, unset) | `apps/web/src/app/site/studio/plan/page.tsx` through `planGeneratorDefault` (`engine-default.ts`; the wizard's default engine; mirrors the setting, the web has no member sign-in) | unset: v2 when `APP_ENV` is `local`, `development` or `test`, v1 otherwise (staging unchanged); `off` is a kill switch to v1; any other value is unset with one server warning (BF-046, D-BF-0460) |
| `PLAN_STUDIO_SIMPLE=on` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (offers Simple and Advanced editing, BF-011; the mode itself is a device setting); with it on, the home is "What would you like to build?" (BF-012) and its words open the conversation (BF-020), and with `PLAN_STUDIO=on` too, `apps/web/src/app/site/studio/plan/examples/page.tsx` shows the example homes | off (PS-1 editor and home) |

| `PLAN_STUDIO_FURNITURE=on` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (generic furniture: the picker, the room action, 2D outlines, 3D boxes and the piece panel, BF-090; a React context carries it) | off (SD-28 open; off on staging) |
| `PLAN_VASTU_ENGINE=v2` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (`planVastuEngine`; the editor's checks read the Vastu engine v2, BF-191) | v1 (today's four-quadrant findings) |
| `PLAN_STUDIO_SIMPLE=on` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (offers Simple and Advanced editing, BF-011; the mode itself is a device setting); with it on, the home is "What would you like to build?" (BF-012), and with `PLAN_STUDIO=on` too, `apps/web/src/app/site/studio/plan/examples/page.tsx` shows the example homes | off (PS-1 editor and home) |

## 2.9 Route map

**Web, public host** (every page `noindex` and behind `PLAN_STUDIO`):

| Route | State |
|---|---|
| `/studio/plan` | exists (PS-1: home and editor in one page; BF-012 Simple home with `PLAN_STUDIO_SIMPLE=on`; `?open=<plan id>` opens a plan saved in this browser) |
| `/studio/plan/examples` | exists (BF-012: example homes; behind `PLAN_STUDIO` and `PLAN_STUDIO_SIMPLE`) |
| `/studio` | proposed by DS-009 (dashboard) |
| `/studio/sign-in` | proposed by DS-008 |
| `/studio/projects/[id]` | proposed by DS-009 |
| `/studio/plan/[planId]` | proposed by DS-010 (editor for a saved plan) |
| `/studio/plan/[planId]/compare` | proposed by DS-011 |
| `/studio/shared/[token]` | proposed by DS-059 |

The public `/studio/*` and the console `/studio` do not collide, because the web is host-split (`apps/web/src/proxy.ts`, `surfaceFor`), but they mean two products.

**API:**

| Route | State |
|---|---|
| `GET /api/v1/plans/status` (optional session) | exists |
| `GET /api/v1/plans`, `POST /api/v1/plans` | exist |
| `POST /api/v1/plans/generate` | exists |
| `GET`, `PUT`, `DELETE /api/v1/plans/:id` | exist |
| `GET /api/v1/plans/ai/status` (session) | exists (DS-042: the four Studio AI capabilities, each off with its reason) |
| `GET /api/v1/plans/:id/boq`, `GET /api/v1/plans/:id/boq.csv` | exist (DS-056) |
| `POST /api/v1/plans/:id/exports/sheets`, `GET` and `DELETE /api/v1/plans/:id/exports/:exportId` | exist (DS-063, behind `features.plan_sheets`) |
| `/api/v1/home-projects` | proposed by DS-009 |
| `/api/v1/plans/:id/versions` | proposed by DS-011 |
| `/api/v1/plans/:id/sources` | proposed by DS-012 |
| `/api/v1/plans/:id/shares` | proposed by DS-059 |
| `/api/v1/plans/:id/comments` | proposed by DS-060 |
| `/api/v1/plans/:id/reviews` | proposed by DS-054 |
| `/api/v1/catalogue/*` | proposed by DS-032 |
| `/api/v1/plans/:id/estimates` | proposed by DS-058 |
| `/api/v1/auth/web/*` (web member session) | proposed by DS-008 |

**Console:** `/studio` belongs to Track C (`apps/web/src/app/console/(app)/studio/`). Plan Studio's console pages use `/plan-studio` (proposed for DS-066, D-DS-006).

## 2.10 Where things are recorded

- Decisions: `docs/decision-log.md`, section "AI Design Studio (DS prompts)", ids D-DS-nnn.
- Architecture decisions: `docs/adr/0003` to `0008`.
- Migration, seed and contracts numbers: `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
- Prompt records: `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/`.

## PS-1 decisions and the prompts that rely on them

All are REVIEW; wording and status are in `docs/decision-log.md`.

| Id | Subject | Relied on by |
|---|---|---|
| D-PS-01 | Editor is a web page at `/studio/plan` behind a switch | DS-008, DS-009, DS-010 |
| D-PS-02 | Side panels become drawers below 1024 px | DS-010, DS-069 |
| D-PS-03 | Plan document `plan-1` | DS-006 |
| D-PS-04 | Walls stored, rooms derived | DS-006, DS-013 |
| D-PS-05 | Six provenance sources | DS-002-A, DS-055 |
| D-PS-06 | Seven-step computed status ladder | DS-054, DS-055 |
| D-PS-07 | 2D canvas is SVG in React | DS-013, DS-014 |
| D-PS-08 | 3D is Three.js, imperative | DS-038 |
| D-PS-09 | Own DXF writer, merge with TB-10's later | DS-062 |
| D-PS-10 | PDF is a browser print sheet; server PDF later | DS-063 |
| D-PS-11 | Wall finder on the device, experimental | DS-023, DS-024 |
| D-PS-12 | Orientation never guessed | DS-018, DS-052 |
| D-PS-13 | Plan limits and 2 MB version | DS-006, DS-002-A |
| D-PS-14 | Fixed grammars; hosted model gated | DS-042, DS-043 |
| D-PS-15 | Migration 0039 and seed 031 | DS-002, DS-009 |
| D-PS-16 | Browser-storage saves until web sign-in | DS-008, DS-010 |
| D-PS-17 | Generator bands on a 50 mm grid | DS-019 |
| D-PS-18 | Default wall and room sizes (assumptions) | DS-017, DS-019 |
| D-PS-19 | Elders widen inner doors by 100 mm | DS-019 |
| D-PS-20 | New closed areas named "Room N" | DS-013 |
| D-PS-21 | PDF upload reads page 1 with pdfjs-dist | DS-012, DS-023 |
| D-PS-22 | Server drops client reviews | DS-054 |
| D-PS-23 | Plans reuse existing error codes | DS-010, DS-011 |

## Differences from the planning documents

Compared with `03-ARCHITECTURE-AND-DEPENDENCY-MAP.md` (this document follows the code):

1. `03` names `apps/api/modules/plans` and `apps/web/components/plan-studio`; the real paths are `apps/api/src/modules/plans` and `apps/web/src/components/plan-studio`.
2. `03` section 3 lists `home_plan_versions` with an "author, note". The table has `created_by` and no note column (`0039_home_plans.sql`).
3. `03` section 3 says `home_plans` is a "plan per project". There is no `project_id` today; DS-009 adds the project link.
4. `03` section 1 shows plan sources in object storage. Today uploaded images stay on the device (D-PS-16); DS-012 adds stored sources.
5. The worker PDFs are the board export (`apps/worker/src/exports/board-pdf.ts`, job `jobs/board-export.ts`) and, since DS-063, the plan drawing sheets (section 2.7l); Plan Studio's browser print sheet stays as "Quick print" (D-PS-10, D-DS-258).
6. The 64 KB body limit gap named in `01` and DS-001 was closed for plan writes by DS-002-A (D-DS-002) before this document.
