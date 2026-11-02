# Track B Part 1 (TB-1): land the AI design slice

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-1/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB1-PLAN.md` |
| Original work | Branch `ai-design-slice` (9 commits on `a828892`), record `docs/phase-aid-implementation.md`, decisions D-AID-01 to D-AID-28 |
| Decisions | D-TB-01 to D-TB-07 |

## For phase TB1.0 (2 Nov 2026)

- Numbers on `main` at `4f339bd` (after TC-1): last migration `0025_studio`, last seed `018_studio_settings`, contracts 0.39.0. The slice takes 0026, 019 and 0.40.0 (D-TB-02).
- Conflict map: only shared lists (contracts index, CHANGELOG, OpenAPI, package version, errors, events, document, tests; settings keys; app module; ideas module export; route coverage; deletion job; migrator test; schema; screen ids; decision log; mobile `package.json`; lock file). The entry-row screens did not change on `main`.
- The measurement-state fix is designed in `TB1-PLAN.md` section 5 (D-TB-03): an `on_site_confirmed` flag, engine rule, and server-side recomputation.
- D-TB-01 to D-TB-07 added to the decision log.

## For phase TB1.1 (2 Nov 2026)

- Branch `track-b/tb1-design-slice` cut from `main` at `a155640`. The 9 `ai-design-slice` commits were cherry-picked in order (`ca51598` to `1616805`); `ai-design-slice` is untouched.
- Conflicts were all in shared lists (D-TB-07):
  - API: app module (Studio and Design modules both registered); ideas module keeps its single `IdeasService` export (D-TC-08); route coverage.
  - Contracts: errors, OpenAPI document registration, the contracts test title ("A4, Studio and design paths"), the screen-id pattern (now `A|H|P|M|N|ADM|C|B|AI|ST|DS`), screen ids (ST and DS both).
  - Database: schema (board canvas, Studio and design tables), migrator test (list `0024`, `0025`, `0026`; settings count 60; the Studio and design describe blocks both kept). In joining the two blocks, the Studio block's last `expect` was first lost; lint caught the unused variable and the line was restored.
  - Records: decision log (D-AID rows after the DS rows); CHANGELOG entry under "Unreleased (track B, TB-1)".
- Renumber (D-TB-02): `0024_design_projects.sql` became `0026_design_projects.sql` and `017_design_settings.sql` became `019_design_settings.sql`, each with a header note. References updated in schema, settings keys, design controller, contracts design, CHANGELOG, `phase-aid-implementation.md`, and D-AID-25 (superseded by D-TB-02). Contracts stay 0.39.0 until TB1.3.
- OpenAPI regenerated. `pnpm turbo run typecheck lint`: 29 of 29 tasks green. Prettier clean.

## For phase TB1.2 (2 Nov 2026)

- **The fix (D-TB-03), tests first:**
  - **Engine** (`packages/design/src/design.test.ts`, "measurement states (D-TB-03)", 3 cases). Failed before the change, pass after:
    - tape, laser and `lidar_scan` are `estimated` unless confirmed on site, and `site_verified` with the confirmation;
    - scaled plans and CAD stay `calibrated`, photos stay `estimated`;
    - `normaliseSceneStates` recomputes every state without changing its input.
  - **Contracts:** `Measurement` gains optional `on_site_confirmed` (new, unreleased routes).
  - **Engine changes:** `stateForSource(source, onSite = false)`; `measurement(value, source, { onSite, note })`; `normaliseSceneStates(scene)`.
  - **API:** `save` stores `normaliseSceneStates(withOrigin(scene))`, so the state is the server's decision. e2e test 17: a `lidar_scan` claiming `site_verified` without the flag comes back `estimated` and not ready for review; with the flag it comes back `site_verified`. It failed before the change.
  - **App:** the room form's tape choice ("I measured the room with a tape or laser") passes `onSite`. Its screen test (choosing tape shows "Measured on site:" and the saved width and door carry `on_site_confirmed: true`) failed before the change.
- **Existing fixtures:** the engine and e2e fixtures that describe tape rooms now pass the confirmation, as the room form does. Without it, four engine tests expecting "ready for review" fell to "concept only", which is the intended new behaviour.
- **Contracts test timeout:** `packages/contracts/vitest.config.ts` (new) sets a 30 s test timeout, as `db` and `worker` already do. Building the whole OpenAPI document passed the 5 s default under a full parallel run (`portfolio.test.ts`, "registers the nine owner operations"); the file passes alone.
- **Checks:** the full `pnpm check` gave:
  - format, lint and typecheck: green;
  - tests: core 208, storage 6, tokens 4, contracts 102, ai 12, web 263, design 31, db 103, worker 104;
  - mobile: 1,801 of 1,803. Two cases timed out under load (B-04 "Populated, saved"; P-06 "owner's own view"); both files rerun alone passed, 114 of 114.

  Run separately: API 918 passed, script tests 22 passed.
