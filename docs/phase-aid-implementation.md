# AI design platform, vertical slice S0 (branch `ai-design-slice`)

Brief: the founder's master prompt for the next stage of Tatva AI (30 Oct 2026). Plan, audit and status: `TATVA-DOCS/26-AI-DESIGN-PLATFORM` (docs 00 to 11). Decisions: D-AID-01 to D-AID-25 in `decision-log.md`. Not pushed, not merged, not on staging; `features.design_studio` is off.

## What was built

| Layer | Files | Notes |
|---|---|---|
| Engine | `packages/design/src/*` (`@tatva/design`) | Geometry (SAT, sectors, point and polygon distance), units (mm, cm, m, ft, in), rule table with sources, scene helpers and measurement states, demo library, commands with undo and redo, validator (GEO, COL, OPN, BED, WRD, LIV, H5-PATH, RM, CEIL, MEAS), rule-based bedroom proposer with explainable signals, typed-edit grammar, isometric massing faces, quantities without rates, Design DNA builder |
| Contracts | `packages/contracts/src/design.ts`, `src/openapi/design.ts`, `errors.ts` | 0.40.0 (written as 0.37.0); CHANGELOG entry; OpenAPI regenerated |
| Database | `migrations/0026_design_projects.sql`, `seeds/019_design_settings.sql` (renumbered from 0024 and 017, D-TB-02), `schema.ts` | `design_projects`, `design_versions`; switch off; limits PROPOSED |
| API | `apps/api/src/modules/design/*` | Status, library, projects CRUD, versioned save with server validation and 409 on conflict, adapt, link share, shared view; Ideas service exported for DNA |
| Worker | `apps/worker/src/jobs/deletion.ts` | J-10 deletes a member's design projects |
| App | `apps/mobile/src/app/design/*`, `src/components/design/*`, `src/lib/design.ts`; entry rows in `components/ideas/IdeaScreen.tsx` and `app/(tabs)/account.tsx` | Room list, new project, room form with states, candidates, SVG plan editor, massing view, findings, quantities, share, shared view |

## Tests added

| Suite | Cases |
|---|---|
| `packages/design/src/design.test.ts` | 21 |
| `apps/api/test/design.e2e.test.ts` | 16 |
| `packages/db/src/migrator.test.ts` (0024 block) | 2 |
| `apps/mobile/src/lib/design-screens.test.tsx` | 7 |

Existing surface tests updated: `apps/api/test/route-coverage.test.ts` (11 routes), `packages/contracts/src/contracts.test.ts` (9 paths), `packages/db/src/migrator.test.ts` (migration list, settings count 57).

## Merge notes

- Migration `0024` and contracts `0.37.0` were the next free numbers on `a828892`; if `main` has moved, renumber at the merge (as D-P14-76 did).
- The app routes are new files; any checkout with `.expo/types/router.d.ts` needs it regenerated before typecheck.
- Ship the app part by EAS Update (no native module added).

## Extension S0.1 (31 Oct 2026): bench sizing and relative edits

Brief: the founder's research and implementation prompt of 31 Oct 2026 (TATVA-DOCS/27). `packages/design/src/sizing.ts` adds `proposeBenchOptions(scene, { wall, users, storage, material_id })` and `seatSpan`; `nl-edit.ts` accepts relative sizes. Tests: `packages/design/src/sizing.test.ts` (7). Decisions D-AID-26 to D-AID-28. Engine only: no API route or app screen yet.
