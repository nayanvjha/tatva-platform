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
