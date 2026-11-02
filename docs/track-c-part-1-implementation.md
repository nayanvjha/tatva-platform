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

## For phase TC1.1 (2 Nov 2026)

- Branch `track-c/tc1-studio` cut from `main` at `2b6b645`; the 5 `design-studio` commits cherry-picked in order as `b7e124d`, `5418fc8`, `df22735`, `43db18c`, `86867b4`. `design-studio` is untouched.
- Conflicts, all in shared lists (D-TC-07):
  - `migrator.test.ts`: migration list `0024`, `0025`; settings count 58 (main's 56 plus `features.studio` and `studio.feed`); both the 0024 and 0025 test blocks kept.
  - `schema.ts`: `M13_BOARD_CANVAS_TABLES` and `M13_STUDIO_TABLES` both in `ALL_TABLES`.
  - `contracts.test.ts`: path list gains the four Studio paths after A4's; title "A3, A4 and Studio paths".
  - `events.ts`, `events.test.ts`: A4 and Studio events both kept.
  - `route-coverage.test.ts`: A4's and the four Studio routes both kept.
  - `decision-log.md`: DS-01 to DS-10 appended after the TC rows.
  - CHANGELOG: the Studio entry renamed from a second "0.38.0" to "Unreleased (track C, TC-1)"; 0.39.0 is set at merge (D-TC-03).
- OpenAPI regenerated: no difference from the merged file.
- One fix: `studio.e2e.test.ts` lines 264 and 272 read `ids.kitchen` from a `Record<string, string>`, which `main`'s stricter `postgres` typing rejects as possibly undefined; now `ids.kitchen!`.
- `pnpm turbo run typecheck lint`: green.
