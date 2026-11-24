# G-25: Admin workspace

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-25-admin-workspace` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-25` |
| Depends on | G-06 (collections admin and moderation), G-11 (image capabilities and run columns), G-24 (credits) |
| Gate | none. Staff management in the console is a security change and a stop-and-explain point |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect one migration (`curation_slots`), one seed (flags, settings), contracts minor bump |
| Flags | `features.admin_ai_providers`, `features.admin_curation`, `features.admin_analytics`, `features.admin_queues`; seeded off, on for local and staging only. The public read of live curation slots is behind `features.admin_curation` too |
| Docs to read | `docs/14_ADMIN.md` (all); `docs/api/API_PLAN.md` sections 1, 6, 8, 9, 10; `docs/database/DATA_MODEL.md` sections 9, 10; `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md`; `docs/testing/TEST_STRATEGY.md` section 3 (G-25 row); TD-14, TD-25, TD-65; G-06, G-11, G-18, G-24 records |

## 1. Objective
Staff run the ecosystem from one console: the navigation is regrouped into five clear groups without breaking old links; ops staff see provider health, routes and spend, monitor every AI run and video job with filters, see queue counts and failed jobs, curate the homepage with a two-person publish for the hero, manage images across sources, review usage dashboards, manage credits, and super admins read the audit log. No key value ever appears in the console.

## 2. Inspect first
- Console shell and nav: `apps/web/src/components/admin/nav.ts` (groups, role filters, `[]` means super admin), `AdminShell`, `PageHeader`, `DataTable`, the access-reason dialog pattern (`X-Access-Reason`); pages under `apps/web/src/app/console/(app)/` (`ai/runs`, `features`, `people`, `images`, `studio`, `spatial`, and others).
- No console `error.tsx` today (`docs/14_ADMIN.md` section 1); add one per group.
- AI admin API: `apps/api/src/modules/ai/admin-ai.controller.ts` (`GET /admin/ai/runs`, `POST /admin/ai/settings`), `apps/api/src/modules/settings/feature-flags.service.ts` (`KEYED_PROVIDERS`, key presence), `AiProvider.health()` in `packages/contracts/src/ai.ts`.
- Admin ops: `apps/api/src/modules/admin-ops/admin-ops.controller.ts` (`rolesFor(method, path)` pattern), `dashboard.service.ts`, `people.service.ts`.
- Two-person rule: `apps/web/src/app/console/(app)/studio/rate-cards/[id]/RateCardActions.tsx`.
- Queues: names in `packages/storage/src/jobs.ts`; producers in `apps/api/src/infra/infra.module.ts` (four producer queues; `notifications` and `video` need read connections for counts).
- Audit: `audit_log`, `apps/api/test/admin-audit-coverage.e2e.test.ts`, `admin-rbac-matrix.e2e.test.ts`.
- Saved SQL pattern for analytics: `apps/api/test/saved-sql.test.ts`.
- Staff CLI: `apps/api/src/cli/staff.ts`, `staff-bootstrap.ts`.
- Record: which pages G-06, G-11, G-18 and G-24 already added, and whether G-26's `job_failures` exists yet (it normally comes after this prompt).

## 3. Dependencies and gates
- Stop if G-06, G-11 or G-24 is not DONE. If G-18 is missing, skip the video jobs page and list it.
- **Queues page:** `docs/14_ADMIN.md` puts it here; `docs/api/API_PLAN.md` puts `GET /admin/ops/queues` and job failures in G-26. Build the read-only counts route and page here (from BullMQ `getJobCounts` and failed sets); leave `job_failures`, retry and discard to G-26 and record the split.
- Subscriptions page: "Payments are not set up yet" until MVP-D-002.
- Staff management in the console: stop-and-explain (section 13); the CLI stays.

## 4. Tasks
1. **Navigation regroup** into Waiting on us, Content, Catalogue, AI and media, People and money (`docs/14_ADMIN.md` section 2), keeping every existing URL. Add `error.tsx` per group.
2. **AI providers page** `/ai/providers`: keys present or absent (never values), last health check and latency, a "Run health check" button (ops), routes per capability with region and "data leaves India", providers enabled with `trains_on_inputs` and terms read date, capabilities on, off or paused, kill switch, envelope and video sub-cap with month spend and in-flight reservations, price lines with source and date. Writes: routes, providers, capabilities and envelope by super admin with a reason, audited (`ai.route.update` and siblings).
3. **Generation monitoring.** Extend `/ai/runs` with filters (capability, status, error code, adapter, model, project, member, date) and columns (cost, credits charged, latency, attempts, data left India); run detail with `ai_run_events` timeline, outputs and checks; images only after an access reason.
4. **Video jobs page** `/video/jobs` with the same pattern, kinds shown separately (AI, animation, walkthrough).
5. **Queues page** `/ops/queues`: per queue waiting, active, delayed, failed, oldest waiting age; failed job list (name, attempts, error class, object ids only). Read-only here.
6. **Homepage curation.** `curation_slots` migration per `docs/database/DATA_MODEL.md` section 9; console editor with preview as the public page would show it; schedule start and end; publish of `home.hero` needs a second staff member (approve route, creator cannot approve); public `GET /curation/slots/:key` read by the website (G-04) with no hard-coded slot content.
7. **Image management** `/images/all`: one searchable list over portfolio images, library assets, studio designs and AI-made collection originals; filters (source, licence, moderation, AI-made, fingerprint hold); actions link to existing rights view, re-run moderation, hide, start a takedown.
8. **Moderation queue** for collection images before publish and AI-made launch originals (G-09), under Waiting on us.
9. **Usage analytics** `/analytics`: named saved queries over `analytics_events`, `ai_runs`, `video_jobs`, `credit_ledger` (daily active members, journey funnel, runs and spend by capability, kept-output ratio, export counts). Counts above a threshold labelled "about". No third-party analytics.
10. **Credits pages** (People and money): person credit panel with ledger and grant form (super admin, reason), prices page (from G-24 routes).
11. **Audit log page** (super admin, read only): search by actor, action, object, date with keyset pagination.
12. **Person record additions:** AI and video usage, credit balance, project count, storage used, deletion state.
13. **Catalogue additions:** read-only "used in" counts for products and a "3D model present" filter.

Files likely touched (confirm in section 2; names are proposals):
- `apps/web/src/components/admin/nav.ts`; new console pages under `apps/web/src/app/console/(app)/ai/providers/`, `video/jobs/`, `ops/queues/`, `curation/`, `images/all/`, `analytics/`, `audit/`, `credits/`; `error.tsx` per group.
- `apps/api/src/modules/ai/admin-ai.controller.ts` (providers, routes, spend, run detail); `apps/api/src/modules/admin-ops/` (queues, audit, analytics); new `apps/api/src/modules/curation/` (staff and public controllers).
- `packages/db/migrations/<next>_curation_slots.sql`; `schema.ts` mirror.
- Contracts for each new response; OpenAPI register files.
- Tests listed in section 10.

## 5. Front end
- Every new page: loading, empty, error, no-permission and feature-off states; `DataTable` with keyset pagination; thumbnails only in lists.
- Health and status shown with icon and word, never colour alone.
- Curation preview at the public page widths; publish dialog states who must approve.
- Screens at 768 and 1280 px (console is desktop-first; check 375 px for the drawer and no horizontal scroll).

## 6. Back end and database
- Routes per `docs/api/API_PLAN.md` section 9: `GET /admin/ai/providers`, `POST /admin/ai/providers/:name/health`, `GET /admin/ai/routes`, `PUT /admin/ai/routes/:capability`, `GET /admin/ai/spend`, `GET /admin/ai/runs/:id`, `GET /admin/images`, `GET|POST|PATCH /admin/curation/slots[/:id]`, `POST /admin/curation/slots/:id/approve`, `GET /curation/slots/:key` (PUBLIC), `GET /admin/analytics/:report`, `GET /admin/audit`; plus `GET /admin/ops/queues` (read only, recorded as moved forward from G-26) and `GET /admin/video/jobs` if G-18 did not finish it.
- Policies: `STAFF(['ops'])` for reads, `STAFF([])` for route, envelope and price writes; analytics `ops` and `support`; audit `super_admin`.
- Rate limits on health checks and writes; all writes audited with reasons.
- `curation_slots` is staff data, not member data; no J-10 change; slot items reference ids only.
- Update `admin-rbac-matrix.e2e.test.ts`, `admin-audit-coverage.e2e.test.ts`, route coverage, OpenAPI.

## 7. AI or provider
Health checks call `AiProvider.health()` through the worker or API registry with rate limits; no generation. Keys are never read into the console response; presence only.

## 8. Security and privacy
- Images of members' homes need an access reason before display.
- Health check results never include request bodies or URLs.
- Analytics queries return aggregates; no member list from analytics pages.
- Two-person rule enforced in the database (`approved_by_staff_id <> created_by_staff_id`) and in the API.

## 9. Errors and edge cases
Provider health call times out (shown as "No answer" with time); route saved to an adapter with no key (allowed, shows "not set up" badge); slot scheduled over another live slot (refused; one live per key); approver is the creator (refused); Valkey down for queue counts (page says counts unavailable); large tables (estimates labelled "about").

## 10. Tests
- API: `apps/api/test/admin-ai-providers.e2e.test.ts`, `admin-curation.e2e.test.ts`, `admin-analytics.e2e.test.ts`, `admin-audit-log.e2e.test.ts`, `admin-queues.e2e.test.ts`; RBAC matrix and audit coverage extended. `pnpm --filter @tatva/api test -- admin-`.
- Web: console screen tests for every state; Playwright `apps/web/e2e/console-ai-providers.spec.ts`, `console-curation.spec.ts`, `console-queues.spec.ts` against the stub. `pnpm --filter @tatva/web e2e -- console-`.
- DB: curation two-person check constraint test.

## 11. Acceptance
Done when:
1. Every page in `docs/14_ADMIN.md` sections 2 to 14 assigned to G-25 exists, or is listed with its reason.
2. RBAC matrix and audit coverage tests pass for every new route.
3. No console response contains a key value (test greps responses for key variable values in test env).
4. Hero slot publish needs a second staff member.
5. Screenshots of each new page at 768 and 1280 px, and the drawer at 375 px.

## 12. Out of scope
`job_failures`, retry, discard and alerts (G-26); payment and subscription management (MVP-D-002); editing staff in the console unless the founder approves; third-party analytics; changing keys from the console (keys stay Railway variables).

## 13. Stop-and-explain points
- **Staff management in the console** (invite, disable, reset TOTP): write the security options and wait for the founder; the CLI stays.
- Any console write to provider keys: never.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-25 row in `docs/implementation-prompts/00_RUN_ORDER.md` (record the queues split with G-26) and TD-14, TD-25, TD-65 notes. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
