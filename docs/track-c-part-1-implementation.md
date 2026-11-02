# Track C Part 1 (TC-1): land Design Studio Phase 1

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-1/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC1-PLAN.md` |
| Original work | Branch `design-studio` (5 commits on `9d4be9e`), record `docs/phase-studio-1-implementation.md`, decisions DS-01 to DS-10 |
| Decisions | D-TC-01 to D-TC-08 |

## For phase TC1.0 (2 Nov 2026)

- Numbers on `main` at `e7dc344`: last migration `0024_board_canvas`, last seed `017_a4_settings`, contracts 0.38.0. The Studio keeps 0025 and 018 and takes 0.39.0 at merge.
- Conflict map: the shared files are only registries and lists (migrator test, schema, contracts CHANGELOG, OpenAPI, package version, contracts and events tests, errors, events, index, settings keys, route coverage, screen ids, decision log); `3fa7ba7` is clean.
- The entry card goes under `AiCanvasHero` in the Boards-only branch of `(tabs)/canvas.tsx` (D-TC-04).
- Load: a new `infra/load/studio-run.mjs` on the `ideas-run.mjs` pattern (D-TC-06).
- D-TC-01 to D-TC-08 added to the decision log.
