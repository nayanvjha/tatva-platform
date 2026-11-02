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

## For phase TC1.2 (2 Nov 2026)

- Entry placement (D-TC-04): `StudioEntry` takes a `screen` prop (C-01 default, B-01 on the Boards-only layout, used for the `studio_opened` screen id) and now sits under `AiCanvasHero` on the Boards-only Canvas layout. Tests first in `boards-screens.test.tsx`: "boards only, Studio on: the Studio entry sits under the hero" (failed before the change, passes after) and "boards only, Studio off: no Studio entry".
- Load (D-TC-06): new `infra/load/studio-run.mjs`; results and method in `infra/load/README.md` "Design Studio feed"; plan in `infra/load/explain-studio.txt`. Local, 34,931 eligible ideas, 2,000 published designs:
  - 5 clients: page 1 p95 271 ms, detail p95 503 ms;
  - 20 clients: page 1 p95 1,882 ms, category p95 2,202 ms, detail p95 2,566 ms; 0 errors.
  - The 500 ms target is missed at 20 clients. Cause: the feed joins the whole `ideas` view, which ranks every eligible idea per request (two sorts spilling about 5 MB to disk, about 206 ms alone) before keeping 21 rows. Handed to TC-2 as backlog C-BL-01; not tuned here.
- Formatting: 10 files from the original branch reformatted to `main`'s Prettier rules (no code change).
- Checks: `pnpm check` ran once on the branch with every package green except 3 mobile cases that timed out under load (`a3-boards` 200% text and Board deleted, `verification-screens` P-06 default; each file took over 320 s); both files rerun alone: 124 of 124 passed. API run alone: 899 passed (885 plus 14 Studio). Script tests: 22 passed. Counts: core 208, storage 6, tokens 4, contracts 102, ai 12, web 263, db 101 (91 plus 10 for 0025), worker 104, mobile 1,795.
