# Plan Studio Part 1 (PS-1): implementation record

Branch `track-b/ps1-plan-studio`, cut from main `ab67c2d` (6 Nov 2026). Plan and research: `TATVA-DOCS/32-AI-DESIGN-STUDIO/` (01 Maket report, 02 audit, 03 specification, 04 build report, 05 review). Decisions D-PS-01 to D-PS-23 in `decision-log.md`.

## What it adds

- **Contracts** `packages/contracts/src/plan.ts`: `PlanScene` (`plan-1`), provenance, brief, findings, status steps, plan API shapes, `PlanLimitsSetting`. Contracts version is set at merge (next free 0.53.0 after TB-10, if TB-10 merges first).
- **Engine** `packages/design/src/plan/`: `analyse` (room tracing), `commands` (plus history), `validate` (checks and ladder), `generate`, `language` (brief reader, edit grammar, preview), `outputs` (quantities, SVG, DXF, 3D boxes), `detect` (wall finder), `india` (room table, door and window values, materials, Vastu preferences), `model` (provenance, blank plan, server normalisation). Exported from `@tatva/design`.
- **Web** `apps/web/src/app/site/studio/plan/page.tsx` and `apps/web/src/components/plan-studio/`: the editor. New dependencies in `apps/web`: `three` 0.187.0, `@types/three`, `pdfjs-dist` 5.4.394, `@tatva/design`; `@tatva/design` added to `transpilePackages`.
- **API** `apps/api/src/modules/plans/`: `GET /api/v1/plans/status`, `GET /plans`, `POST /plans`, `GET /plans/:id`, `PUT /plans/:id`, `DELETE /plans/:id`, `POST /plans/generate`. Settings keys `planFeatures`, `planLimits`.
- **Database** `0039_home_plans.sql`, seed `031_plan_studio_settings.sql`, `schema.ts` tables, migrator test lists 0039 and 77 settings.
- **Worker** account deletion removes `home_plans` (versions cascade); deletion diff seeds them.

## Switches

| Switch | Default | Effect |
|---|---|---|
| `PLAN_STUDIO` (web server env) | unset (off) | `/studio/plan` answers 404 unless `on` |
| `features.plan_studio` (setting, seed 031) | off | Every `/plans` route but `status` answers 404 |

## Run it locally

```
cd apps/web && PUBLIC_HOST=localhost:3100 ADMIN_HOST=admin.localhost:3100 APP_ENV=local PLAN_STUDIO=on npx next dev --port 3100
```

Then open `http://localhost:3100/studio/plan`. Build `packages/contracts` and `packages/design` first (`pnpm build` in each) because the web app reads their `dist`.

## Tests

`packages/design/src/plan/plan.test.ts` (27), `apps/web/src/components/plan-studio/plan-studio.test.tsx` (5), `apps/api/test/plans.e2e.test.ts` (6), `apps/worker/test/deletion-diff.test.ts` (updated), `packages/db/src/migrator.test.ts` (updated).

## Not in this Part

Web sign-in, saving the editor to the API, sharing, room hand-off, a review flow, a hosted language model, AI renders, multi-floor, phone viewer. See `TATVA-DOCS/32-AI-DESIGN-STUDIO/04-BUILD-REPORT.md` §5 and §6.

## Fixes after PS-1

DS-002-A (7 Nov 2026, D-DS-001 to D-DS-003):

- **Unscaled lengths stay estimates.** Walls traced, dragged or checked on a plan image with no scale are `ai_estimate` with a note ("Traced on an image with no scale" or "Checked on an image with no scale"). The Inspector shows "Estimate (no scale)", and the status ladder stops at "Rule checked" with "Set the scale to measure traced walls." Setting the scale (`calibrate_underlay`) makes them `calibrated`; wall-finder walls stay "found" until checked.
- **Large plans save.** `POST /plans` and `PUT /plans/:id` accept up to 2.2 MB; every other route keeps 64 KB.
- **SVG escaping.** Room names with a single quote are escaped as `&#39;`. The DXF writer writes names as plain group-code text and needs no change.

DS-013 (8 Nov 2026, D-DS-100 to D-DS-107):

- **Known limitation 8 resolved.** "Room stretch works on rectangular rooms only" (`TATVA-DOCS/32-AI-DESIGN-STUDIO/04-BUILD-REPORT.md`) no longer holds: any side of any closed room can be stretched (`move_room_edge`), every side can grow or shrink at once (`offset_room`), and `move_room_side` works for rectangles at any angle. The room drag (DS-028) still needs a rectangle set square to the sheet.
- **Walls at any angle.** Room tracing, holes (free-standing wall groups inside a room), least width, rectangle detection, snapping and typed length and angle work for walls at any angle. See "Geometry: angles, polygons and tolerances" in `docs/architecture/design-studio.md`.

DS-014 (8 Nov 2026, D-DS-110 to D-DS-117):

- **Known limitation 10 resolved.** "Room areas are approximate" (centre-line area less half of each bounding wall) no longer holds: every closed room's area is measured inside its wall faces (`RoomGeom.inner_polygon`), exact for square rooms to the millimetre, less holes, columns and free wall pieces. "(approximate)" stays only where the inside outline cannot be built or a bounding wall is an AI estimate.
- **Walls drawn as solid shapes.** Corners mitre, T-joins keep the through wall whole, crosses and stars close each sector, and free ends stop at the node. Four wall types (External, Internal, Partition, Glass) and drawn columns. Carpet area by the RERA Act 2016 section 2(k) method, a labelled Tatva built-up area and the true footprint. See "Wall faces and joins" and "Areas: definitions and sources" in `docs/architecture/design-studio.md`.

DS-015 (8 Nov 2026, D-DS-130 to D-DS-140):

- **Known limitation 6 resolved in the editor.** "Single floor" (`TATVA-DOCS/32-AI-DESIGN-STUDIO/04-BUILD-REPORT.md`) no longer holds for drawing: a plan can have up to six floors, switched above the canvas or with Page Up and Page Down, added empty or copied from another floor, and deleted. Stairs join floors with a computed riser height and an opening cut in the floor above; the floor below shows faintly. Checks, the status ladder and quantities work per floor and for the whole home. Still to come: floors from a brief (DS-021), whole-house 3D (DS-038) and one DXF with all floors (DS-062). See "Levels, stairs and voids (DS-015)" in `docs/architecture/design-studio.md`.

DS-019 (8 Nov 2026, D-DS-155 to D-DS-165), with DS-018 (D-DS-145 to D-DS-149):

- **Known limitation 7 resolved for generator v2.** "The generator slices rectangles into bands, ignores facing for zoning and does not apply setbacks" (`TATVA-DOCS/32-AI-DESIGN-STUDIO/04-BUILD-REPORT.md`) no longer holds when generator v2 runs: it reads the plot's buildable envelope from DS-018 (setbacks applied, outer wall faces on the envelope), zones the home from the site's entrance edge or main road (compass only for the optional Vastu preference score), clips rooms to angled and stepped envelopes, and scores each layout with plain reasons. Generator v1 is unchanged and stays the default until the founder turns on `features.plan_generator_v2` (seed 033, off). See "Generator v2 (DS-019)" in `docs/architecture/design-studio.md`.

DS-021 (8 Nov 2026, D-DS-175 to D-DS-184):

- **Known limitation 6 resolved for generation.** "Single floor" (`TATVA-DOCS/32-AI-DESIGN-STUDIO/04-BUILD-REPORT.md`) no longer holds for the generator: the brief wizard asks for one floor, a G+1 or a duplex (G+2 behind "More floors") and what goes on each floor, and generator v2 lays out up to three floors with one stair that lines up on every floor, its opening cut in the floor above, bathrooms and kitchens stacked where it can, and the outer walls on the same footprint. Still to come: whole-house 3D (DS-038), one DXF with all floors (DS-062), projections and cantilevers, and plots that are not rectangles. See "Multi-floor generation (DS-021, part of generator v2)" in `docs/architecture/design-studio.md`.

## India home data and its sources (DS-051)

`packages/design/src/plan/india/` holds the India-specific data the plan engine reads; `india.ts` re-exports it so older imports keep working.

- `sources.ts`: the source registry (`INDIA_SOURCES`, ten sources: Haryana Building Code 2017, Model Building Bye-Laws 2016, RERA Act 2016, Indian Bureau of Mines yearbooks 2019 and 2022, GI application 405, World Housing Encyclopedia report 154, popular Vastu practice and two published Vastu guides). Every figure names one of them or `tatva-assumption` with a reason; `sources.test.ts` walks every figure.
- `rooms.ts`: the room table (values unchanged from PS-1), each row with `min_source` and `target_source`; `roomMinimumFor` (city overrides only when a plan's site names a city rule set; none exist until DS-017 part B); `roomSizeGuide` for the inspector.
- `typologies.ts`: apartment, independent house, row house, villa (D-DS-240).
- `storage.ts`: loft (MBBL 2016 4.6), shoe rack and pooja unit (Tatva assumptions) (D-DS-242).
- `regional-materials.ts`: ten sourced material notes in six regions, no prices (D-DS-246).
- `vastu.ts`: the three default preferences, `activeVastuPreferences`, the facing note and the banned-word check (D-DS-241, D-DS-245). More preferences wait on SD-13.

The full source list with URLs and access dates, and the room table review, are in `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/DS-051-indian-home-data.md`.

## Water and air: wet areas, kitchens and ventilation (DS-052)

Layout checks only. No pipe is sized, routed or sloped; every finding ends "Layout guidance only: ask a plumber or engineer." Figures and their sources are in `packages/design/src/plan/india/wet-areas.ts` (NKBA Kitchen Planning Guidelines, Haryana Building Code 2017 clauses, or labelled Tatva assumptions) and in `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/DS-052-wet-areas-sources.md`.

| Rule | Severity | Basis | What it checks |
|---|---|---|---|
| `PL-WET-01` | warning | assumption | A bathroom, kitchen or utility that neither shares 600 mm of wall with nor sits within 1,500 mm of another wet room (only when a floor has two or more) |
| `PL-WET-02` | info | geometric | The walls wet rooms share: the likely service walls |
| `PL-WET-03` | warning or info | regulation (bathroom, HBC 7.4(4)(i)(b)) or assumption | Multi-level plans only: a wet room over a habitable room below (warning), or stacked over wet rooms (info). Skipped on one-level plans |
| `PL-KIT-01` | warning | guideline (NKBA G3) | No fitting kitchen layout gives a work triangle with each leg 1,200 to 2,700 mm and at most 7,900 mm in all |
| `PL-KIT-02` | warning | assumption ("Tatva guide") | The best fitting layout gives under 2,400 mm of usable counter, or no layout fits |
| `PL-VENT-01` | warning | regulation (HBC 7.4(4)(i)(a), (ii)) | A bathroom with no window or ventilator on an outside wall and no shaft void beside it |
| `PL-VENT-02` | warning | regulation (HBC 7.4(3)(iv), 7.4(2)(iii)) | A kitchen with no window on an outside wall |

- `wet.ts`: `wetClusters`, `sharedWetWalls`, `wetStackPairs`, the findings, `WET_AREA_RULES` (for DS-046's catalogue) and `isWaterAndAirRule`.
- `kitchen.ts`: `kitchenLayoutCandidates` (parallel, L, U, island, single wall; four-cornered kitchens only), `workTriangle`, `counterRun`, `arrangeWorkPoints`, `kitchenKindsFitting` (size only, for the generator). Candidates are computed, never stored (D-DS-282).
- `ventilation.ts`: `hasOutsideWindow`, `hasShaft`, the findings.
- Generator v2 breaks score ties towards a kitchen that fits better than a single wall (D-DS-286); wet clustering and stacking were already scored.
- Web: a "Water and air" group in Checks, a "Show wet areas on the plan" switch with a legend in the plan inspector, kitchen layout cards with a canvas preview, and a fixed note on kitchen, bathroom and utility inspectors (D-DS-289).
