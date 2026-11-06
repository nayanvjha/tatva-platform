# Track B Part 10 (TB-10): benchmark harness and exports

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB10-PLAN.md` and `phases/TRACK-B-PART-10/`. Decisions D-TB-84 to D-TB-96 in `docs/decision-log.md`. Branch `track-b/tb10-bench-exports` from `main` `ab67c2d`.

## For phase TB10.0

Plan written 6 Nov 2026, no code. No migration and no seed. Contracts at merge.

## For phase TB10.1

Engine only, in `packages/design`. Commit `e387f7a` on `track-b/tb10-bench-exports`. No migration, no seed, no contracts change, no new dependency. Nothing pushed.

### Files

| File | What it holds |
|---|---|
| `src/export-dxf.ts` | `sceneToDxf(scene)`: ASCII DXF R12 (AC1009), HEADER (version, extents), TABLES (LTYPE CONTINUOUS and DASHED; LAYER WALLS, OPENINGS, STRUCTURE, SERVICES, FURNITURE, DIMS, NOTES), ENTITIES (LINE and TEXT only), EOF. Also `DXF_LAYERS`, `sizeText`, `sceneMeasurements`, `estimatedMeasurementCount`, `outlineSegments` (each outline edge with the measurements its length comes from) |
| `src/export-gltf.ts` | `sceneToGlb(scene)`: binary glTF 2.0; `triangulate` (ear clipping for the outline) |
| `src/benchmark/fixtures-v0.ts` | `fixturesV0()`, `FIXTURE_SET`, `FIXTURE_LABEL`, `REFERENCE_LABEL`, fixture types |
| `src/benchmark/metrics.ts` | `METRIC_RULES` (H1, H2 and H3, H5 rule ids), `SEVERITY_WEIGHTS`, `SEVERITY_TABLE` (status PROPOSED), `severityClass`, `dimensionErrors`, `spread`, `scoreCandidate` |
| `src/benchmark/index.ts` | `runBenchmark(options)`, `benchmarkMarkdown(report)`, `EXPORT_EDITABILITY` (DXF 1, glTF 2), `REVIEWER_MEASURES` |
| `scripts/benchmark.mjs`, `package.json` script `benchmark` | Builds, writes `benchmark/reports/fixture-v0.json` and `.md` and the fixtures as data in `benchmark/fixture-v0/<id>.json`, then runs prettier on them |
| `src/tb10.test.ts`, `src/benchmark/benchmark.test.ts` | 12 and 8 tests |

### How the exports read the scene

- Both upgrade a v1 scene first; a v1 scene and its upgrade give identical bytes (tested).
- DXF: plan y runs south and DXF y runs up, so every point is written as (x, D minus y). Walls follow `roomOutline`, so notches show. Openings are drawn across their wall with jambs and a label; columns as outlines; beams as dashed outlines; service points as a small cross with kind, position and height; each object footprint on FURNITURE with its label at the centre; DIMS has the overall width and depth and every outline edge; NOTES has "Units: millimetres. Tatva tatva-design-validator-2 rules-2026.11-v2. Sizes marked est. are estimates." and the ceiling height. A size gets " est." when any measurement it is computed from is estimated (an outline edge depends on the room width or depth and on the notches at its ends). R12 has no units header variable, so units are stated in the note.
- glTF: metres, Y up, plan x to X, height to Y, plan y to Z. Walls are the inner wall faces (zero thickness, double sided) so the model's bounds equal the room; openings are cut out of their wall. Columns, beams and objects are prisms of their plan footprint. One node per piece named `<id> <label>`, `extras` with `object_id`, `kind`, `estimated`; a root room node with units, engine, rules version and `estimated_count`. One material per colour from the library swatches (sRGB converted to linear). POSITION, NORMAL and index accessors all carry min and max. An object's `estimated` follows the room plan (its place is measured from the walls); its size is the catalogue size.

### fixture-v0 rooms

All labelled "fixture-v0, synthetic, not bench-v1"; every reference layout is labelled "engineering reference, not an expert answer" and validates with zero errors (warnings allowed).

| Id | Task | Room |
|---|---|---|
| fx-01-small-bedroom | T1 | Bedroom 2,700 x 3,000, tape on site |
| fx-02-small-bedroom-east-door | T1 | Bedroom 2,800 x 3,100, door on the east wall |
| fx-03-l-living-corner-column | T4 | Living 4,200 x 5,500, north-east notch 1,500 x 1,500, corner column |
| fx-04-l-bedroom-corner-column | T4 | Bedroom 3,600 x 4,200, north-west notch 900 x 1,200, corner column |
| fx-05-living-columns-beam-x | T5 | Living 4,500 x 6,000, two columns, 450 mm beam west to east |
| fx-06-living-columns-beam-y | T5 | Living 4,000 x 5,200, two corner columns, 450 mm beam north to south |
| fx-07-conflicting-brief | T9 | Master bedroom 3,000 x 3,300, brief: king bed, walk-in wardrobe, desk |
| fx-08-estimated-width | T10 | Bedroom, width photo estimate 3,080 against a truth of 3,000 (80 mm) |
| fx-09-sketch-living | T10 | Living from a sketch: width 4,200 against 4,150, ceiling assumed 2,900 against 2,850 |
| fx-10-master-bedroom | general | Master bedroom 3,600 x 4,200 |
| fx-11-living | general | Living 4,200 x 5,500 |
| fx-12-kids-bedroom | general | Kids bedroom 3,000 x 3,400 from a scaled plan |

T4 uses a notch and a corner column in place of a splayed wall (scene v2 has no splayed walls, D-TB-55).

### Measured results (copied from `benchmark/reports/fixture-v0.md`, run date 2026-11-06T00:00:00.000Z)

Engine tatva-design-validator-2, rules rules-2026.11-v2, layout method rule_based_layout_v1. Fixture numbers prove the harness; they are not a baseline and set no target (24/06 §7).

| Measure | Value |
|---|---|
| Fixtures (with a candidate) | 12 (12) |
| Dimensional error, all stated dimensions, median / p95 mm (n) | 0 / 3600 (115) |
| Of which room and openings, median / p95 mm (n) | 0 / 0 (84) |
| Of which placement distance from the engineering reference, median / p95 mm (n) | 2730.6 / 3803 (31) |
| Geometry validity (zero H1 findings) | 100% |
| Collisions (H2, H3) per output | 0 |
| Clearance and other rule findings per output: regulation / guideline / assumption / geometric | 0.167 / 0 / 0.75 / 0 |
| Circulation failures (H5) per output | 0.917 |
| Provenance coverage (findings with a source) | 100% |
| Defect score (PROPOSED weights), mean per output / total | 5 / 60 |
| Defects by class S1 / S2 / S3 / S4 | 2 / 0 / 20 / 0 |
| Time to first valid design, median / max ms (measured, not pinned) | 115 / 329 |

| Fixture | Task | Dim. error median / p95 mm | Geometry valid | Collisions | Clearance reg / guide / assump / geom | Circulation | Defect score | Missing brief items |
|---|---|---|---|---|---|---|---|---|
| fx-01-small-bedroom | T1 | 0 / 1559 | yes | 0 | 1 / 0 / 2 / 0 | 1 | 16 | desk |
| fx-02-small-bedroom-east-door | T1 | 0 / 152.1 | yes | 0 | 1 / 0 / 2 / 0 | 1 | 16 | none |
| fx-03-l-living-corner-column | T4 | 0 / 3803 | yes | 0 | 0 / 0 / 0 / 0 | 1 | 2 | none |
| fx-04-l-bedroom-corner-column | T4 | 0 / 3023.3 | yes | 0 | 0 / 0 / 0 / 0 | 0 | 0 | none |
| fx-05-living-columns-beam-x | T5 | 0 / 4124.6 | yes | 0 | 0 / 0 / 0 / 0 | 1 | 2 | none |
| fx-06-living-columns-beam-y | T5 | 0 / 3600 | yes | 0 | 0 / 0 / 0 / 0 | 1 | 2 | none |
| fx-07-conflicting-brief | T9 | 0 / 2730.6 | yes | 0 | 0 / 0 / 2 / 0 | 2 | 8 | desk |
| fx-08-estimated-width | T10 | 0 / 2535.9 | yes | 0 | 0 / 0 / 2 / 0 | 1 | 6 | none |
| fx-09-sketch-living | T10 | 25 / 3750 | yes | 0 | 0 / 0 / 0 / 0 | 1 | 2 | none |
| fx-10-master-bedroom | general | 0 / 3175.5 | yes | 0 | 0 / 0 / 0 / 0 | 0 | 0 | none |
| fx-11-living | general | 0 / 3800 | yes | 0 | 0 / 0 / 0 / 0 | 1 | 2 | none |
| fx-12-kids-bedroom | general | 0 / 2779.1 | yes | 0 | 0 / 0 / 1 / 0 | 1 | 4 | desk |

Timing figures change from run to run and are not pinned; every other score is pinned in `benchmark.test.ts`.

### Tests

`packages/design`: 107 tests in 5 files before, 127 in 7 files after (12 export tests, 8 benchmark tests). Typecheck, lint, test, build and prettier check passed, package-scoped only.

### Readings and limits

- Dimensional error follows 24/06 §4 and includes the placement of pieces that also appear in the reference; that part is a distance from an engineering reference, not an error against a measured fact, so the report shows it separately. It dominates the p95 because the engine often uses another wall than the hand-placed reference.
- The room and opening part is 0 except where a T10 fixture states a value off the truth (80 mm width in fx-08; 50 mm width and 50 mm ceiling height in fx-09), which is the intended reading: the engine keeps the stated measures and marks them estimated.
- "Clearance violations" counts every failing finding outside H1, H2, H3 and H5, split by the engine's rule bases (regulation, guideline, assumption, geometric). No rule has a manufacturer basis yet, so 24/06's manufacturer split is not available.
- The two S1 findings are RM-01 (room area below the Haryana Building Code minimum) in the two T1 rooms, which are smaller than 9.5 m² by construction.
- H5-PATH is S1 when the finding names a door (the way in is blocked) and S3 when it names a piece; the whole severity table is PROPOSED.
- Requirement satisfaction, conflict detection (T9, T10), code-check precision and recall, quantity accuracy, budget deviation, visual quality and multi-view consistency are listed as "not scored: needs reviewer". `missing_brief_items` is shown for the reviewer only.
- adaptRoom takes no brief items, so the T9 brief is recorded but not passed to the engine.
- The exports were checked by readers written in the tests, not yet opened in LibreCAD, QCAD or a glTF viewer.

## For phase TB10.2

Contracts and API. Commit `f62907e` on `track-b/tb10-bench-exports`. No migration, no seed, no new dependency. Contracts version and CHANGELOG heading not changed (set at merge, D-TB-96; the CHANGELOG has no Unreleased section). Nothing pushed.

### Route and shape

`GET /api/v1/design/projects/:id/export?format=dxf|glb`: READ access (session, active or suspended), L-DESIGN rate limit (`limits.rate.design_write_per_min`, 60 per member per minute; each call builds a file), owner only.

`DesignExport` (strict): `format` (`dxf` or `glb`), `filename` (slug of the project title plus `.dxf` or `.glb`, lower-case letters, digits and hyphens, at most 50 characters before the extension, `design` when nothing is left), `content_type` (`application/dxf` or `model/gltf-binary`), `bytes` (decoded length), `data_base64`, `units` (`mm` for DXF, `m` for glTF), `estimated_count` (`estimatedMeasurementCount` of the scene), `engine` (`ENGINE`, `tatva-design-validator-2`), `generated_at`. Also `DesignExportFormat` and `DesignExportQuery` (strict `{format}`).

The file is always made from the stored scene's v2 upgrade, whatever `x-tatva-scene-versions` says (the file is not a scene on the wire). Nothing is stored.

### Errors

| Case | Answer |
|---|---|
| Format missing, unknown, or upper case | 400 `VALIDATION_FAILED` (ZodPipe on the query) |
| Another member's project, or no such project | 404 `DESIGN_PROJECT_NOT_FOUND` (same as `GET projects/:id`) |
| `features.design_studio` off | 404 `NOT_FOUND`, as every design route but status (D-TB-93: no new switch) |
| Project at version 0 (no room yet) | 422 `DESIGN_ROOM_REQUIRED` (as adapt and bench-options) |
| Signed out | 401 |

### Files

| File | Change |
|---|---|
| `packages/contracts/src/design.ts` | `DesignExportFormat`, `DesignExportQuery`, `DesignExport` |
| `packages/contracts/src/openapi/design.ts`, `openapi/tatva-api.generated.json` | `exportDesign` path and the `DesignExport` schema; regenerated with `pnpm --filter @tatva/contracts openapi` (only additions) |
| `packages/contracts/src/contracts.test.ts` | path list gains `/design/projects/{id}/export` |
| `apps/api/src/modules/design/design.controller.ts`, `design.service.ts` | route, `exportScene`, `exportFilename` |
| `apps/api/test/route-coverage.test.ts` | inventory gains `GET /api/v1/design/projects/:id/export session` |
| `apps/api/test/design-export.e2e.test.ts` | new, 7 tests |

### Tests

`design-export.e2e` 7 new, all pass against the local database: DXF decodes, file name from the title, DIMS text holds 3600 and 4200, ends with EOF; GLB header and chunks are valid and POSITION bounds are 3.6 x 2.9 x 4.2 m; a photo-estimate room gives `estimated_count` 4 (width, depth, ceiling, door) and "3600 est."; a tape room 0; a v1 save and a v2 save of its upgrade give identical bytes for both formats, with and without the v2 header; another member 404; version 0 is 422; signed out 401; `pdf`, `DXF`, empty and missing format 400; switch off 404 with the same code as `GET projects/:id`. Also run and passing: design, design-v2, design-bench, design-assistant e2e, route-coverage, rate-limit-coverage, conventions (76 tests). Contracts 220 tests before and after (one list edited). Contracts and api typecheck and lint clean; prettier check clean on touched files.

## For phase TB10.3

App. Commit `0ad5c7b`. No analytics events (D-AID-17). Not run on a phone or simulator.

### What it does

- `lib/design.ts`: `designApi.exportDesign(id, format)` and `exportDesign(id, format)`, parsed with `DesignExport`.
- `components/design/ExportSheet.tsx` (new): BottomSheet "Export" with rows "Plan drawing (DXF)" and "3D model (glTF)" and the line "Opens in free CAD and 3D viewers. Sizes marked est. are estimates." A row calls the API, writes `data_base64` to `Paths.cache/<filename>` with expo-file-system `File` (`write(..., { encoding: 'base64' })`), calls `Sharing.shareAsync` with `application/dxf` (UTI `com.autodesk.dxf`) or `model/gltf-binary` (UTI `org.khronos.gltf.binary`), then deletes the cache copy, as PresentScreen does. The pressed row shows "Preparing the file" and a spinner and both rows are off while busy. An error closes the sheet and shows the toast "The file could not be made. Try again." Offline both rows are off with "Connect to export." (`useOffline`; the global offline strip still shows). With unsaved edits the sheet says the file comes from the last saved version.
- `DesignEditor.tsx`: an "Export" chip in the plan tools row (testID `design-export`) beside "Talk it through".
- `copy.ts`: DS export lines; the hints, the saved-only line and the failure line are PROPOSED (no design sheet draws them).
- `components/Display.tsx`: `ListRow` takes an optional `testID` (needed for `export-dxf` and `export-glb`).

### Tests

`design-tb10-screens.test.tsx` 6 new: sheet opens with both rows and the line; DXF calls `?format=dxf`, writes base64 and shares with `application/dxf`, cache copy removed; glTF likewise with `model/gltf-binary`; busy row; API error toast and no share; offline rows off, no call. Design screen suites (design-screens, tb7, tb8, tb9, ai-design-link) and a4-present: 68 tests before, 74 with the new file, all pass. Mobile typecheck, token lint and eslint clean; prettier check clean on touched files.

### Readings and limits

- The UTIs are the common ones for DXF and glTF binary; whether iOS offers a viewer for each depends on the apps installed. To check on the phone walk.
- The chip sits in the plan view's tools row only (the 3D tab has no tools row).
- Files were not yet opened in LibreCAD, QCAD or a glTF viewer.

## For phase TB10.4

Merge, deploy, app update, smoke and walk. 7 November 2026.

- Full check on the branch (format, lint, typecheck, test for all 40 tasks, script tests): the first run gave 39 of 40, with the TB-9 weights test in `packages/design/src/tb9.test.ts` timing out at 5256 ms under load. Fix `f5592e7` gives that one test a 30 second timeout; the design suite then passed 127 of 127 and the rerun was clean.
- Contracts set to 0.53.0 at merge (D-TB-96), CHANGELOG entry added.
- Merged into `main` with `--no-ff` as `1239518` and pushed. CI `ci` and `images` passed on `1239518`.
- Track C merged TC-15 on top (`d867fdf`, contracts 0.54.0). Staging deployed `d867fdf`, which contains `1239518`: api, worker, web, edge and edge-admin all SUCCESS, `/healthz` 200.
- EAS update on the preview channel, runtime 0.3.0: group `8a807842-958b-4eff-ac1e-09aced741660`.
- Staging smoke (scratch script, allowed test numbers, nothing printed that is secret):
  - L-shaped room (north-east notch 1500 by 1500), a 300 mm column, a door and a photo-estimate depth saved as scene v2: 200, 0 errors. A layout from Adapt saved: 5 objects.
  - DXF export: 200, `smoke-export-room.dxf`, `application/dxf`, 5424 bytes, `estimated_count` 1. Decoded: starts with `SECTION`, ends with `EOF`, layers DIMS, FURNITURE, NOTES, OPENINGS, STRUCTURE, WALLS (no SERVICES layer, as the room has no service points), the 4200 dimension text present, "est." present.
  - glTF export: 200, `smoke-export-room.glb`, `model/gltf-binary`, 19128 bytes. Header magic `glTF`, version 2, length matches, 14 nodes, POSITION bounds 4.200 x 2.900 x 5.500 m (the room), the column node present.
  - `format=ifc`: 400 VALIDATION_FAILED. Another member: 404 DESIGN_PROJECT_NOT_FOUND. Project deleted, both sessions logged out.
  - Two smoke script mistakes were fixed on the way, not product faults: the blank v2 scene lacked `wall_thickness_mm`, `services` and `rule_overrides` (400 until added), and the first size reading took normals into the bounds (1 m too large on each axis).
- Walk page "Tatva exports walk": https://claude.ai/artifact/Wzua1cZsfeow54Sb7UfR5Y, R-601 to R-610 (`WALK-TB10.md`), capabilities declared and a probe write read back and removed.

## For phase TB10.5

Records. `docs/development-phases.md` gains the TB-10 row; `05-STATUS-AND-SEQUENCE.md` marks TB-10 READY FOR FOUNDER WALK; report 06 gains the TB-10 done note; `RESERVATIONS.md` records contracts 0.53.0 (no migration, no seed). The worktree `.wt-track-b` is removed.

Next Track B Part: none can start. TB-11 waits on founder decisions MVP-D-003, NB-15 and AI-07; the later Parts in report 06 wait on outside inputs. Open after the walk: opening the files in LibreCAD or QCAD and a glTF viewer (R-604, R-606), and the PROPOSED benchmark severity table.
