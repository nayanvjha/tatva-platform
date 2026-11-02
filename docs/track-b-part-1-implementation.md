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

## For phase TB1.3 (2 Nov 2026)

- **Version and merge:**
  - Contracts set to 0.40.0. CHANGELOG entry under 0.40.0, with the `on_site_confirmed` line.
  - OpenAPI regenerated, adding `on_site_confirmed` (48 lines); CI's drift step checks this.
  - Merged into `main` as `1f5628f` (merge of `track-b/tb1-design-slice`) and pushed.
- **CI** run 41501030611: green (lint, typecheck, test, build; web smoke; secret scan; AI evaluation; workflows).
- **Staging** on `1f5628f`: api, worker, web, edge, edge-admin SUCCESS; the api log shows `applied: 0026` and seed 019; `/healthz` 200. `GET /design/status` answered `{"enabled":false}` before the switch.
- **Switch-on (D-TB-04):** the staging api `STAGING_FEATURES` now also lists `features.design_studio`; `/design/status` answered `{"enabled":true}` after the redeploy. Production is untouched.
- **Smoke on staging** (one sign-in as 9000000001, no code or token printed):

  | Step | Result |
  |---|---|
  | Create | 201 |
  | Save a confirmed tape room | 200: width `site_verified`, `ready_for_review` |
  | Save a scan claiming `site_verified` with no confirmation | 200: width `estimated`, `concept_only` (D-TB-03 on the live server) |
  | Stale save | 409 `DESIGN_VERSION_CONFLICT` |
  | Share | 200, token issued |
  | Open the link signed out | 200, no owner fields |
  | Revoke, then reopen | 404 `DESIGN_SHARE_NOT_FOUND` |
  | Delete, then read | 204, then 404 |
  | Sign out | 204 |

- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS: update group `7789708f-ac67-4b52-a2c8-abfa8aa43f76`.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TB1.md` has 18 steps (B-001 to B-018). The tracker page "Tatva design walk", https://claude.ai/artifact/2EcncfA9RiXLN2ZTtxKX1s, passed the probe mark round trip (written, listed, deleted). Bench sizing is engine-only and is not in the walk; it comes to the app with TB-7.

## For phase TB1.4 (2 Nov 2026)

- Status, report and reservations updated (see the commit). `ai-design-slice` stays in place as the record of the original work; `main` holds it as `1f5628f`.
- Open:
  - the founder's design walk;
  - TB1-Q1 (keep the room designs on for staging; default yes);
  - TB1-Q3 (links and entry rows; default keep).
- Next Track B Part: TB-2 (AI capability specs and room analysis on the fake adapter, no founder decision needed) or TB-7 (living room and bench in the app).
