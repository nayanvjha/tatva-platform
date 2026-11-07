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
| `packages/contracts` (`src/plan.ts`) | Plan shapes `plan-1`, `PlanLimits`, API bodies | Hold logic beyond parsing | `packages/contracts/src/plan.ts` |
| `packages/design/src/plan` | Geometry, rooms from walls, commands, checks, ladder, generator, grammars, SVG, DXF, 3D boxes, wall finder | Read storage, the network, the clock or unseeded randomness | `packages/design/package.json` ("no framework, no I/O"); ADR 0003 |
| `apps/api/src/modules/plans` | Ownership, the switch, versions, re-running checks on every write | Trust client reviews, status or `site_verified` | `plans.service.ts` (`prepare`) |
| `home-projects` (DS-009), `catalogue` (DS-032), `reviews` (DS-054), `shares` (DS-059), `estimates` (DS-058) | Their own records, under the same rules as `plans` | Write another module's trust fields | not built |
| `packages/ai` | Adapters (fake only), registry, guards, licence gate, PII strip | Hand unparsed output to the engine | `packages/ai/src/registry.ts`, `fake*.ts`, `licence.ts`, `pii.ts` |
| `apps/worker` | Long jobs and their progress | Write reviews or approvals | `apps/worker/src/jobs/board-export.ts`, `jobs/deletion.ts` |
| `apps/web/src/components/plan-studio` | Editing, local drafts, display of the server's status | Decide the final status (display only once saves reach the API) | `Editor.tsx`, `Canvas2D.tsx`, `Inspector.tsx` |
| Phone app (`apps/mobile`) | Room designer; plan viewer later (DS-040) | Edit whole-home plans before DS-041 | `apps/mobile/src/app/design` |

## 2.4 Data flow of a save (as built)

1. The editor keeps the plan in browser storage (D-PS-16). **It does not call the API yet**; DS-010 wires it.
2. `PUT /api/v1/plans/:id` with `{ base_version, scene }` (body up to 2.2 MB, D-DS-002, `apps/api/src/common/http/body.ts`).
3. `ZodPipe(SavePlan)` in `plans.controller.ts`; access `realm: 'app'`, session; rate limit `L-PLAN`.
4. `PlansService.save`: the switch (`features.plan_studio`), `owned(..., lock = true)` takes `FOR UPDATE` on the plan, compares `current_version` with `base_version` (409 `DESIGN_VERSION_CONFLICT`), checks `limits.plans.versions_per_plan`.
5. `PlansService.prepare`: keeps the stored reviews (client reviews are dropped), `normalisePlanProvenance`, `PlanScene.parse`, `validatePlan`, `statusLadder`, `currentStatus`.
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

## 2.6 AI path

1. A capability endpoint calls the gateway (`apps/api/src/modules/ai/gateway.service.ts`). Its order, as built: the global AI flag, the capability switch (`ai.capabilities.*`), the kill switch and paused list, a route with an enabled adapter (`ai.routes`, `ai.providers`), consent; then in `createRun`: the licence and no-training rule (TC-15), input files, dedupe replay, one active run, quota (`ai.limits`), the monthly envelope; then PII strip and the queue.
2. The worker runs the adapter (`apps/worker/src/ai/run.ts`) from `packages/ai` (fake adapters only: `fake.ts`, `fake-assistant.ts`, `fake-pro.ts`).
3. Output is parsed by a contracts schema (`packages/ai/src/validate.ts`) before use.
4. Only parsed output may become a brief or engine commands, which the engine validates like any edit.

No model output reaches `@tatva/design` unparsed. **No Studio AI capability exists yet.** MVP-D-003 (zero user-facing AI in the MVP) keeps every Studio capability off for members; OD-02, OD-03 and OD-08 are open, so no real provider is chosen. Plan Studio's words today are fixed grammars, not a model (D-PS-14).

## 2.7 Limits (as built)

| Limit | Value | Where |
|---|---|---|
| Walls, nodes, openings, rooms | 400, 800, 200, 100 | `PlanLimits`, `packages/contracts/src/plan.ts` |
| Scene size in a version | 2 MB (`pg_column_size`) | `home_plan_versions_scene_ck`, `packages/db/migrations/0039_home_plans.sql` |
| JSON body, plan writes | 2,200,000 bytes | `PLAN_JSON_BODY_LIMIT_BYTES`, `apps/api/src/common/http/body.ts` (D-DS-002) |
| JSON body, every other route | 64 KB | `JSON_BODY_LIMIT_BYTES`, same file |
| Plans per member, versions per plan | 20, 500 | `limits.plans`, `packages/db/seeds/031_plan_studio_settings.sql` |
| Plan writes | 60 a minute (`L-PLAN`, setting `design_write_per_min`) | `apps/api/src/modules/plans/plans.controller.ts` |

The 64 KB against 2 MB gap that DS-001 measured is closed for the two plan write routes by DS-002-A. DS-006 reviews the limits again for `plan-2`.

## 2.8 Switches

| Switch | Where | Default |
|---|---|---|
| `PLAN_STUDIO=on` environment variable | `apps/web/src/app/site/studio/plan/page.tsx` (`notFound()` otherwise; `robots` noindex) | off |
| `features.plan_studio` setting | `PlansService.assertOn`; seed 031 | off |

## 2.9 Route map

**Web, public host** (every page `noindex` and behind `PLAN_STUDIO`):

| Route | State |
|---|---|
| `/studio/plan` | exists (PS-1: home and editor in one page) |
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
5. The only worker PDF today is the board export (`apps/worker/src/exports/board-pdf.ts`, job `jobs/board-export.ts`); Plan Studio's PDF is a browser print sheet (D-PS-10).
6. The 64 KB body limit gap named in `01` and DS-001 was closed for plan writes by DS-002-A (D-DS-002) before this document.
