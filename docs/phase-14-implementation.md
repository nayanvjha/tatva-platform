# Phase 14 (P14 Admin operations): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P14-PLAN.md` (27 Oct 2026, phase 7.0; it wins over `02-MASTER-ROADMAP.md` "## P14 Admin operations" where they disagree), the frame list `phases/.p14-design-frames.txt` (294 frames, 244 to build) and `phases/.p14-design-notes.md`. Build prompts: `phases/PART-7/`, phases 7.0 to 7.7 and 7.10 (analytics, 7.8 and 7.9, is recorded in `phase-15-implementation.md`). Specification: 08 §4.3, §4.5, §4.6, §4.12 and the §5 matrix; 12 admin §2 to §8; SRS ADMIN-005 to 021. Decisions `D-P14-01` onward in `decision-log.md`.

## Scope

One ops person runs a full day in the console without the developer:

- **Ops and Super admin:** ADM-02 Today (what waits, the oldest age, supply by category, the maintenance switch for Super admin), ADM-04 People, ADM-25 Person record (suspend, reinstate, sign out everywhere, publishing, hide and restore), ADM-21 Reports queue (reports, auto-hidden, held images, high severity, past SLA), ADM-26 Report case (one decision with a reason and a stated consequence).
- **Support:** reads people and reports with an access reason; may dismiss, hide and warn; never suspends (MVP-D-033), restores or releases (MVP-D-079); the console shows Suspend disabled with "Requires Ops role".
- **Members:** a suspended person sees A-17 and gets NTF-35; reinstated, NTF-36; signed out everywhere, NTF-53; reporters get NTF-32 with no details; authors NTF-34, NTF-33 or NTF-15; publishing NTF-54 and NTF-55; maintenance shows A-23.
- **CLI for the rest (DS §20):** data requests, account restore, audit queries, settings.
- **Not here:** Shop rows and the Shop rail (A5, A7), ADM-18, 19, 20, 22 screens (CLI), ADM-27, break-glass, ops email, a production console.

| Part 7 phase | What | Status |
|---|---|---|
| 7.0 | Plans, frames, design notes (no code) | IMPLEMENTED (`P14-PLAN.md`, `P15-PLAN.md`, frame and gap files) |
| 7.1 | Data, contracts and pure rules (T01 to T10) | IMPLEMENTED |
| 7.2 | Today and People API (T11 to T16) | IMPLEMENTED |
| 7.3 | Account actions API (T17 to T22) | IMPLEMENTED |
| 7.4 | Reports and moderation API (T23 to T30) | IMPLEMENTED |
| 7.5 | CLI and maintenance (T31 to T38) | IMPLEMENTED |
| 7.6 | Console: Today, People, Person record (T39 to T44) | IMPLEMENTED |
| 7.7 | Console: Reports, Report case, console states (T45 to T49) | IMPLEMENTED |
| 7.8, 7.9 | P15 analytics (see `phase-15-implementation.md`) | IMPLEMENTED |
| 7.10 | Sweeps, runbooks, deploy, builds, records (T50 to T57) | IMPLEMENTED; ready for founder test |

## Phase 7.1 (27 October 2026): data, contracts and pure rules

No Part 6 walk findings were reported, so there were no T00 fixes.

| Task | What | Where |
|---|---|---|
| T01 Migration 0021 | Grants only (D-P14-02): `tatva_admin` gets `UPDATE (status, severity, assigned_staff_id, decided_by_staff_id, decided_at, reporter_notified_at, updated_at)` on `reports` and `INSERT` on `moderation_actions`. The API already writes through `tatva_app` (it connects as `tatva_api`, a member of both, D-RW-05), so this keeps the documented role honest rather than unblocking anything. `reports` already had every decision column (0011) | `packages/db/migrations/0021_admin_operations.sql` |
| T02 Seed 015 | `moderation.sla_hours` 24 (12 §8.4; D-P14-11) and its settings key | `packages/db/seeds/015_p14_settings.sql`; `apps/api/src/modules/settings/keys.ts` |
| T03 Audit append-only | Already enforced for every role, the owner included, by the 0001 trigger (migrator test "makes audit_log append-only, even for the owner"). D-P14-03 needs no migration | none |
| T04 Contracts | `admin-ops.ts`: dashboard, people list and search (exactly one of phone, name, id; no free text in a query), person record (full and Support scope, masked phone "+91 XXXXX X3210" as ADM-04 draws it), reveal, suspend, reinstate, sessions revoke, publishing, reports queue (report and held-image items, tab counts), report case (six target types, the message excerpt, board thumbnails, AI provenance, the standing decision), patch, decision (reason code paired with the action), hide, restore, `ModerationSlaHoursSetting`; OpenAPI for all 17 operations under `staffSession`; contracts 0.33.0 | `packages/contracts/src/admin-ops.ts`, `src/openapi/admin-ops.ts`, `openapi/tatva-api.generated.json` |
| T05 to T07 Core rules | `ADMIN_OPS_ROUTES` (the 08 §5 rows as data, with grants per role, reason level, audit actions, the reveal limit) and `rolesFor`; `allowedDecisions`, `decisionRefusal`, `decisionNotices`, `decidedStatus`, `reportOutcomePhrase`; `SUSPENSION_EFFECTS` and `mayReinstate`; `compareQueueItems` and `isPastSla`; `maskIndianPhone`, `looksLikePhone`; `MODERATION_REASON_TEXT` and `reasonText` | `packages/core/src/admin-ops.ts` |
| T08 Notice copy | In-app NTF-32 (11 wording: "Thank you for your report. We reviewed it and took action." or "...did not find a breach of our rules."), NTF-34, NTF-35, NTF-36, NTF-53, NTF-54, NTF-55; push for NTF-54 and NTF-55 from the SRS catalogue; NTF-32 and NTF-53 never push; push links `/account`, `/suspended`, `/home`, `/pro/portfolio` | `apps/api/src/modules/notifications/catalogue.ts`; `packages/core/src/push.ts` |
| T09 Staff events | `admin_login`, `user_suspended`, `user_reinstated`, `report_decided`, `data_request_resolved` with the 13 §2.3.10 props, staff actor (`staff_or_system` for data requests, which the worker can also resolve), all never forwarded | `packages/contracts/src/events.ts`; `apps/api/src/common/analytics/server-events.service.ts` |
| T10 Record | This file and decision rows D-P14-01 to D-P14-38 | `docs/` |

### Tests added

| Suite | Count | What |
|---|---|---|
| `packages/db` migrator "0021 admin operations (P14)" | 3 | `tatva_admin` column grants on `reports` exactly; no INSERT or DELETE; moderation actions insert only; the SLA seed |
| `packages/db` seeds | 1 changed | 54 settings rows |
| `packages/contracts` `admin-ops.test.ts` | 11 | No `q` on people browse; one search kind; phone format; masked phone; suspension reasons; decision and reason pairing; patch; hide and restore targets; SLA bounds; staff events never forwarded and strict; OpenAPI operations under the staff session |
| `packages/contracts` `contracts.test.ts` | 1 changed | The path list with the 15 new paths |
| `packages/core` `admin-ops.test.ts` | 18 | Matrix shape, Support limits, maintenance for Super admin only, reasons and the reveal limit; decisions per role and target, notices, statuses; suspension effects and separation; queue order and SLA; phone mask and phone-in-name; reason words |
| `packages/core` `push.test.ts` | 1 changed | NTF-54 and NTF-55 pass the push lint |
| `apps/api` `catalogue.test.ts` | 3 | Exact 11 and SRS wording; no code, dash or link shown; NTF-32 in-app to A-13, NTF-53 in the security group |
| `apps/mobile` `push.test.ts` | 1 changed | Push link routes may live in the `(tabs)` group |

### Decisions (this phase)

- D-P14-03 is met by the existing trigger; no grant change.
- D-P14-18 is no longer needed: `moderation_reason_code` already holds the suspension codes (0001 line 27), so a suspension writes its code to both the user row and the moderation action.
- D-P14-22 is replaced by the SRS: publishing suspension is NTF-54 and restore NTF-55 (SRS 10210, 10211), not NTF-33.
- D-P14-36 (REVIEW): the member-facing reason words for codes A-17 does not already word are PROPOSED.
- D-P14-37: NTF-53 names "Tatva support" instead of a `{support_contact}` value until a support line is configured.
- D-P14-38: the `reports.decision` 409 carries `details.decision` (08 says `INVALID_STATE`, kept).

### For phase 7.2

- Build `apps/api/src/modules/admin-ops` and read `@Access` roles from `rolesFor(method, path)` so the matrix in core is the single source.
- `GET /admin/dashboard`: held images are files with `moderation_status = flagged` (08 §4.3.1), not every upload waiting for staff review (D-RW-04); keep the two apart (D-P14-24). Support gets `category_density: null`. `failed_sections` lists any section that threw; the rest still answer.
- People search: phone needs `X-Access-Reason` and writes `user.search_phone` with `result_count` and `result_ids`, never the phone; name search case-insensitive on `users.name` and `professionals.search_text` (08 §4.5.2); `EXPLAIN` decides D-P14-23.
- The reveal copies the verification reveal (`@RateLimit({ id: 'L-31', limit: 30, windowS: 3_600, key: 'user' })`, no-store).

## Phase 7.2 (28 October 2026): Today and People API

| Task | What | Where |
|---|---|---|
| T11 Today | `GET /admin/dashboard`: verifications (initial and re-review waiting, sent back, oldest, past SLA), reports (open, in review, high, auto-hidden, oldest, past `moderation.sla_hours`), held images (`files.moderation_status = flagged` only, D-P14-24), data requests (deletions due in 48 hours, exceptions, exports requested and failed), supply by active category (MVP-D-047), maintenance state; each section read on its own and named in `failed_sections` when it fails; Support gets `verifications` and `category_density` null (D-P7-39, 08 §5 row 3); `no-store` | `apps/api/src/modules/admin-ops/dashboard.service.ts` |
| T12 Browse | `GET /admin/users`: status, role and verification filters, newest first, signed cursor bound to the filters, no phone; any `q` is 422 `USE_BODY_SEARCH`; `pending_consent` rows never listed (MVP-D-050) | `people.service.ts`, `admin-ops.controller.ts` |
| T13 Search | `POST /admin/users/search`: phone (exact, normalised, `X-Access-Reason` required, audit `user.search_phone` with `result_count` and `result_ids` only), name (substring on `users.name` and `professionals.search_text`, `%` and `_` literal, a phone typed into it refused with `name_holds_number`), id (deleted accounts too); masked phone "+91 XXXXX X0001" | same |
| T14 Record | `GET /admin/users/{id}`: `X-Access-Reason`, audit `user.read_private` `{scope}` in the transaction before the answer; account (masked phone and email, `suspended_by_you` for the ADM-25 info line), professional (category, verification, publishing, copyright strikes as `ReportsService.copyrightHides` counts them, latest case: status only for Support), consents, deletion, reports about and by the person, moderation history with staff names, blast radius (open conversations, published projects, public profile, active sessions); `no-store`; the same 404 for unknown, `pending_consent` and malformed ids | same |
| T15 Reveal | `POST /admin/users/{id}/reveal`: phone or email, `X-Access-Reason`, audit `user.reveal_phone` or `user.reveal_email` with the field only, 30 per hour per staff member (L-31), `no-store`, 409 `INVALID_STATE` when there is no value | same |
| T16 Wiring | `AdminOpsModule`; `@Access` roles read from `rolesFor` in `@tatva/core` so the matrix is the one source; four routes in the pinned route-coverage list | `admin-ops.module.ts`, `app.module.ts`, `test/route-coverage.test.ts` |

D-P14-23 settled: name search over 10,000 seeded people plans as a sequential scan and runs in 4.4 ms (`EXPLAIN ANALYZE`, local PostgreSQL 16, 28 Oct 2026), so no index is added (D-P14-39).

### Tests added

| Suite | Count | What |
|---|---|---|
| `apps/api` `admin-people.e2e.test.ts` | 18 | Today for Ops (counts, oldest, past SLA, density, no names) and Support (no verifications, no density); one failing section keeps the rest; member session and no session 401; browse (no phone, no `pending_consent`, filters, cursor bound to filters, `q` 422); search (phone needs a reason, audit ids never the number, invalid phone, phone in the name field, name and business name, `%` literal, id finds deleted, two kinds refused); record (reason required, audit before return, masked contact only, Support scope, one 404 for three causes); reveal (value, no-store, audit field only, canary absent from every audit row, 409, reason required, the 31st reveal 429 per staff member) |
| `apps/api` `route-coverage.test.ts` | 1 changed | Four admin routes pinned |

### For phase 7.3

- Suspend, reinstate, sessions revoke and publishing join `AdminOpsController`; read roles with `rolesFor`.
- `GET /admin/users/{id}` already returns `suspended_by_you` from the latest `suspend` moderation action on the person; the reinstate refusal (D-P14-19) reads the same row.
- The blast radius the suspend dialog shows comes from the record; the suspend response recounts it inside the transaction.
- Postgres parameters for times must be ISO strings (`now.toISOString()`), not `Date` objects, in `db.sql` templates.

## Phase 7.3 (28 October 2026): account actions API

| Task | What | Where |
|---|---|---|
| T17 Suspend | `POST /admin/users/{id}/suspend`: Ops and Super admin (Support 403 `STAFF_ROLE_REQUIRED`), C2 reason, code from the suspension subset. One transaction: user status, `suspended_at`, code; every session revoked with reason `suspended` (devices go with them); `suspend` moderation action with the code as it is; audit `user.suspend` with before, after and the blast radius; NTF-35; `user_suspended` (staff actor, never forwarded). The blast radius (open conversations, public projects, public profile) is counted before the change. 409 `INVALID_STATE` with `details.status` for a member who is not active; 404 for unknown and `pending_consent` | `apps/api/src/modules/admin-ops/account-actions.service.ts`, `admin-ops.controller.ts` |
| T18 Member side | The old token is 401, device rows are gone, profile and project are 404 and absent from discovery; signing in again gives the restricted session (`GET /me` shows `suspended`, other routes 403 `ACCOUNT_SUSPENDED`); the NTF-35 row exists | `test/admin-account-actions.e2e.test.ts` |
| T19 Reinstate | `POST /admin/users/{id}/reinstate`: C1 reason; 403 `SELF_ACTION_NOT_ALLOWED` for the staff member of the latest `suspend` action (D-P14-19); status, `suspended_at` and code cleared; sessions stay revoked; `reinstate` action (`other`); audit `user.reinstate`; NTF-36; `user_reinstated` with `days_suspended`; `visible_again` from the visibility rule | same |
| T20 Sign out everywhere | `POST /admin/users/{id}/sessions/revoke`: every staff role, C1 reason; 409 when no live session; sessions revoked with reason `admin`, devices removed; audit `user.sessions_revoke` `{sessions_revoked}`; NTF-53 in-app (security group). The member's next call is 401 and they sign in again | same |
| T21 Publishing | `POST /admin/professionals/{id}/publishing`: C2 to suspend, C1 to reinstate (reason level read after the body); suspend needs at least one upheld copyright hide; 409 on a repeat either way; `suspend_publishing` or `reinstate_publishing` action (`copyright`); audit `professional.publishing_suspend` or `_reinstate`; NTF-54 or NTF-55. Published work stays public (D-P14-41). The repeat rule `applyCopyrightRule` for 7.4 (D-P14-45); `ReportsService.copyrightHides` now takes a transaction | `account-actions.service.ts`, `safety/reports.service.ts` |
| T22 Sweep | Every write refuses a staff member's own member account (D-P14-43); four routes pinned in route coverage; audit rows checked for phones and names | `test/route-coverage.test.ts` |

### Tests added

| Suite | Count | What |
|---|---|---|
| `apps/api` `admin-account-actions.e2e.test.ts` | 16 | Support refused; C2 length and code subset; suspension effects end to end with the member side; repeat 409; 404 for unknown and `pending_consent`; own member account 403; reinstate refused for the suspender and Support, allowed for another Ops, profile back, old token still 401; reinstate of an active member 409; Support signs a member out (401, devices gone, NTF-53, audit) and the member signs in again; 409 with no live session; reason required; publishing refused with no strike and for Support; suspend with C2, published work stays, new publish 403 `PUBLISHING_SUSPENDED`, NTF-54; reinstate with C1, NTF-55, actions and audit rows; the repeat rule at the threshold, ignoring a restored hide, and not twice; no phone or name in any of these audit rows |
| `apps/api` `route-coverage.test.ts` | 1 changed | Four admin routes pinned |

### For phase 7.4

- A report decision or `moderation/hide` with `reason_code = copyright` calls `AccountActionsService.applyCopyrightRule(tx, staffId, subjectUserId, reason)` inside its own transaction, after inserting the hide (`AdminOpsModule` exports the service).
- A `suspend` decision should reuse the suspension effects in `account-actions.service.ts` (split the inner write out of `suspend` if needed) so both paths write the same rows; the decision adds `report_id` to the moderation action and `is_from_report: true` to `user_suspended`.
- Raw SQL inside a Drizzle transaction uses `tx.execute(sql\`...\`)`; `sql.raw(professionalPublicSql(...))` splices the visibility rule.

## Phase 7.4 (28 October 2026): reports and moderation API

| Task | What | Where |
|---|---|---|
| T23 Queue | `GET /admin/reports`: tabs all, reports, auto_hidden, held_images, high_severity, past_sla; status, target, reason and assigned filters; one row per target with distinct open reporters, the highest sibling severity and the latest auto-hide; held images are flagged cover and portfolio files with no open report; severity then age; signed cursor bound to the filters; tab counts; no names, no notes; every staff role | `apps/api/src/modules/admin-ops/reports-admin.service.ts` |
| T24 Case | `GET /admin/reports/{id}`: `X-Access-Reason`, audit `report.read_private` with `excerpt_message_ids` before the answer. User (name, roles, status), message (up to 5 member messages either side, the reported one marked), project (status, image files), photo (file, status), board (title, item count, up to 12 file ids), AI output (MB-8 provenance, never prompt or output). Reporter by id and role only; other reports on the target; subject history and copyright strikes; `allowed_actions` from `allowedDecisions`; the standing decision when decided | same |
| T25 Patch | `PATCH /admin/reports/{id}`: take, assign (active staff only), severity (Support 403); R reason; audit `report.assign` and `report.severity_change`; 409 when decided | same |
| T26 Decision | `POST /admin/reports/{id}/decision`: reason level by action; `decisionRefusal` (Support suspend and restoring dismiss 403, hide of a person 422); one transaction closes every open sibling, writes the action (with `report_id`), the target change, audit `report.decide` (ids, codes, visibility fields; never the note), NTF-32 once per reporter, the subject's NTF-15, NTF-33, NTF-34 or NTF-35, and `report_decided`; dismiss of an auto-hidden message, project or photo restores it with a `restore` action; suspend runs `AccountActionsService.suspendWithin` (identical effects, `is_from_report: true`); a copyright hide runs the repeat rule; a second decision is 409 `INVALID_STATE` with `details.decision` | same, `account-actions.service.ts` |
| T27 Held images | Image review's route serves ADM-21 (D-P14-51): Support may remove a flagged image only; approving a flagged photo releases its held project (D-P14-48) | `admin-files/*` |
| T28 Hide and restore | `POST /admin/moderation/hide` (projects and photos, Ops and Super admin, C1, 409 when already hidden, NTF-15 or NTF-33, copyright rule) and `POST /admin/moderation/restore` (messages, projects and photos, Ops and Super admin, releases a staff hide or the three-reporter hold, 409 when nothing is hidden) | `moderation.service.ts`, `@tatva/db` `reopenPortfolioProject` |
| T29 Privacy | Canary note and message body absent from audit, analytics, notifications and moderation actions | `test/admin-reports.e2e.test.ts` |
| T30 Wiring | Migration 0022 (`moderation_target` board, ai_output, D-P14-46); NTF-33 copy for messages, boards and AI designs; six routes pinned in route coverage | `packages/db/migrations/0022_moderation_targets.sql`, `notifications/catalogue.ts` |

### Tests added

| Suite | Count | What |
|---|---|---|
| `apps/api` `admin-reports.e2e.test.ts` | 17 | Queue grouping, order, held image row, counts, Support read, no names or notes; tabs, target filter, cursor walk and a cursor refused under other filters; message excerpt bounds and audit ids, Support's allowed actions on an auto-hidden project, 404; take, assign, Support re-rate 403, assign to a non-staff id 400, audits; Support suspend and restoring dismiss 403, hide of a person 422; project hide closing three siblings with NTF-32 once each and NTF-15, staff event; 409 with the standing decision; Support warn with NTF-34; dismiss restoring an auto-held photo; Support refused hide and restore; second copyright hide suspends publishing, repeat hide 409; project restore to hidden while publishing is paused, never-hidden restore 409; Support remove but not approve a held image; approving a held photo republishes its project; suspend by decision with report on the action and the event; privacy canaries |
| `packages/db` `migrator.test.ts` | 1 added | 0022 enum values |
| `apps/api` `route-coverage.test.ts` | 1 changed | Six admin routes pinned |

### For phase 7.5

- Maintenance (`GET` and `PUT /admin/settings/maintenance`) joins `AdminOpsController`; read roles with `rolesFor`.
- The CLI commands read and write through the same services where one exists (`AccountActionsService` for `account:restore` if it reverses a suspension).

## Phase 7.5 (28 October 2026): audited CLI and the maintenance switch

Built to P14-PLAN §8 (T31 to T38).

- **Shared shape (T31).** `apps/api/src/cli/cli-common.ts`: `--by` takes an email or a staff id and must be an active staff member in the command's roles; reasons use the same limits as `X-Action-Reason` (1 to 500 characters, C2 at least 10); results are `{ ok, code, message }`, a refusal prints `CODE: message` and exits 1. `ADMIN_CLI_COMMANDS` in `@tatva/core` lists each command's roles, reason and audit actions for the 7.10 coverage suite.
- **`data:list`, `data:resolve` (T32)** in `cli/data.ts` (D-P14-53, D-P14-54).
- **`account:restore` (T33)** in `cli/data.ts` (D-P14-55).
- **`audit:query` (T34)** in `cli/audit.ts`: filters by actor, action (exact or `prefix.*`), entity (`type` or `type:id`), from, to, limit 1 to 500; lines or `--json` (D-P14-56).
- **`settings:get`, `settings:set` (T35)** in `cli/settings.ts`, writing through `modules/settings/settings-write.ts` (D-P14-57).
- **Verification CLI (T36).** `verification:cli revoke` and `reinstate` exist since P7 and their tests in `admin-verification.e2e.test.ts` pass in the 7.5 check: DONE, nothing changed.
- **Maintenance (T37).** `GET` and `PUT /admin/settings/maintenance` in `AdminOpsController` with `MaintenanceAdminService` (D-P14-58). The existing `MaintenanceGuard` answers member routes 503 `MAINTENANCE` with Retry-After.
- **Scripts and runbook (T38).** `apps/api/package.json` gains `data:list`, `data:resolve`, `account:restore`, `audit:query`, `settings:get`, `settings:set`; `docs/deploy.md` has a Staff CLI section with the `railway ssh` form.

### Tests added

- `test/admin-cli.e2e.test.ts` (18 tests, Valkey 15, phones `97790`): every command's success, wrong role, missing or short reason, invalid input and audit row; the in-review report block on resume; cancel restores the account, sends NTF-38 once and writes one staff event; restore refused after the grace period and while J-10 runs; JSON lines parse; schema message on an invalid setting; maintenance on (app 503 with Retry-After, `/app/status` and staff routes keep working) and off; a package script for every core CLI entry.
- `test/route-coverage.test.ts`: the two maintenance routes.

### For phase 7.6

- ADM-02's maintenance region calls `GET` and `PUT /admin/settings/maintenance` for Super admin only; the other roles read `maintenance_enabled` from the dashboard.
- No CLI command has a screen; "Recent actions" stays listed (D-P14-33).
- Before 7.10 pushes: `origin/main` now has `0021_sample_content.sql` and contracts 0.33.0 from the app UI work, while local `main` has `0021_admin_operations.sql`, `0022_moderation_targets.sql` and its own 0.33.0. The merge renumbers the P14 migrations to follow origin and bumps contracts to 0.34.0.

## Phase 7.6 (28 October 2026): Today, People and the Person record in the console

Built to P14-PLAN T39 to T44 from `tatva-admin-operations.html` (frames in `phases/.p14-design-frames.txt`).

- **Kit (T39).** `components/admin/Operations.tsx` (Region with count line and lateness, RegionError, MiniTable, Panel, KeyValues, HistoryPanel, AuditedNotice, LatePill, WhatHappens) with `operations.module.css`; `MaintenanceControl.tsx`; the access reason dialog gains `record`, `phone_search` and `person_phone` (nothing preselected, D-P14-65); ReasonDialog takes a field label, helper, missing-reason text, guidance line and notice. Shown on `/kit` (Operations section) with a Playwright check.
- **ADM-02 Today (T40)** at `console/(app)/(today)/` (its own route group so its loading state is Today's only): the sentence, the Verifications, Reports and Held images ledger with up to five oldest rows, density for Ops and Super admin, the maintenance region for Super admin, Refresh with the stale banner, section errors, all clear, offline, j, k, Enter and o (D-P14-60, D-P14-62).
- **Rail (T41).** People and Reports were already in `nav.ts` in the sheet's order. Badges for Verifications and Reports from the dashboard, refreshed on navigation and focus; the maintenance banner links Super admin to the switch ("Turn off on Today") (D-P14-63).
- **ADM-04 People (T42)** at `console/(app)/people`: name or account ID and phone searches by POST body, the phone search behind its access reason, every drawn state, filters and the filter browse (D-P14-64).
- **ADM-25 Person record (T43)** at `console/(app)/people/[id]`: the access reason over a skeleton before any read, the header with the audited-read notice and Show phone, Overview, Professional, Safety and Activity tabs, and the Suspend, Reinstate, Sign out everywhere, Hide and Restore project and Restore publishing dialogs with their success, failure, 403 and 409 states (D-P14-59, D-P14-61, D-P14-66).
- **API.** `AdminPersonRecord` gains `projects` and `activity` (D-P14-59); the admin people e2e checks them.
- **Helpers.** `lib/operations.ts` (sentence, count lines, labels, history and status lines, search input rules, badge counts) with unit tests; `lib/today.ts` loads Today on the server and on Refresh.

### Frames (build marks only)

| Group | Build frames (P14-PLAN) | Built as drawn, except | Spec |
|---|---|---|---|
| ADM-02 Today | 15 | No Shop rows or "orders" wording (later A5, A7; D-P14-27); no data-requests line (D-P14-28); "Session ended" is the existing ADM-01 notice (`auth.spec.ts`); report and held rows carry no names (D-P14-62) | `today.spec.ts` |
| ADM-02 maintenance | 15 | C2 reason instead of C1; "On since" without "turned on by" (D-P14-60) | `today.spec.ts` |
| ADM-04 People | 23 | The browse pager has no "1 to 25 of 64" range (no total from the API); no j and k on rows (D-P14-64) | `people.spec.ts` |
| ADM-25 Person record | 30 | Report tables without Type (D-P14-66); Hide and Restore inactive for Support (D-P14-61); no Enquiries count (D-P14-59) | `person-record.spec.ts` |
| ADM-25 account dialogs | 15 | none | `person-record.spec.ts` |
| 37.x kit (C2 suspend 4, AR record 1, AR phone search 1, AR person record reveal) | as marked | "Recent actions" stays listed (D-P14-33) | `kit.spec.ts`, `person-record.spec.ts`, `people.spec.ts` |

### Tests

- Playwright: `today.spec.ts` 12, `people.spec.ts` 11, `person-record.spec.ts` 15 and one new `kit.spec.ts` check, all green at 1280 with the 900 frames set inside the specs (the mobile project skips them). The stub API (`e2e/stub-api.ts`) answers the dashboard, queue, maintenance and browse reads, with scenario cookies for all clear, one section failed, load failed and maintenance on; browser writes and the record are routed per test (`e2e/operations-routes.ts`). `verification-routes.ts` now forwards the badge refresh to the stub.
- The whole web suite: 240 passed and 48 skipped; the three `hosts.spec.ts` checks fail in both projects on this laptop because Node cannot resolve `admin.localhost` for API requests (`getaddrinfo ENOTFOUND`). The browser can, and that spec is unchanged by this phase.
- Unit: `lib/operations.test.ts` (7).

### For phase 7.7

- ADM-21 and ADM-26 reuse `Region`, `MiniTable`, `HistoryPanel`, `AuditedNotice`, `WhatHappens` and the extended ReasonDialog. The moderation sheet's short-reason line is "Write at least 10 characters." (D-P14-34): pass it through `missingText`, or add a short-reason override, when building those dialogs.
- Today links report rows to `/reports/{id}` and held images to `/reports?filter=held_images`; the record links reports to `/reports/{id}`. Both pages are 7.7.
- The access reason dialog needs `report` and `held_image` kinds for ADM-26 and the held image panel (titles in ops 37.2).

## Phase 7.7 (28 October 2026): Reports queue, Report case and console-wide states

Built to P14-PLAN T45 to T49 from `tatva-admin-moderation.html` and `tatva-admin-shell.html`.

- **ADM-21 Reports** at `console/(app)/reports`: the six tabs with counts, Status, Type and Reason filters as URL state, one row per item with the drawn row names (by role, D-P14-67), severity with the triangle icon, tags for auto-hidden and held, the late pill, Handling, the decided lists, filtered empty, cleared, load failed, refresh failed with rows kept, offline, j, k and o, and the held image panel with Release and Remove through the image review route (D-P14-70, D-P14-71). The Image review page stays its own rail entry (D-P14-24, D-RW-04 volume).
- **ADM-26 Report case** at `console/(app)/reports/[id]`: the access reason first ("this conversation" for a message, set by the queue link), the take on open (D-P14-69), the reported item for message, project, photo, user, board and AI output, the reporter note, other reports, history, the decision panel with each action's reasons and disabled lines, the confirm dialogs with what happens, who is told and the standing reporter line, the outcome with "Next report", the colleague conflict with Reload, and Restore content (D-P14-68, D-P14-72, D-P14-73). "Skip to decision" and Esc to the queue.
- **Console-wide (38.3, 31.6).** The idle warning banner (D-P14-74); offline and maintenance banners on every page (built in 7.6); session expiry to ADM-01 and back (built earlier, now checked on the P14 pages); no placeholder (D-P14-75).
- **API.** `AdminReportCase.subject` (D-P14-67); the reports e2e checks it.
- **Kit.** Access reason kinds `report_message`, `report`, `held_image`; `ButtonLink` takes `full`; `lib/moderation.ts` with unit tests.

### Frames (build marks only)

| Group | Build frames (P14-PLAN) | Built as drawn, except | Spec |
|---|---|---|---|
| ADM-21 Reports queue | 32 | Subject by role (D-P14-67); decided lists without Decided and Decided by (D-P14-71); the held panel's context without names and Release with a dialog reason (D-P14-70); "Session ended" is the existing ADM-01 notice | `reports.spec.ts` |
| ADM-26 Report case | 36 | Reporter and senders by role; no Severity select; AI output without its image; "Item deleted by its owner" and "Reported item failed to load" not reachable (D-P14-72); 1024 sticky footer not built (PROPOSED) | `report-case.spec.ts` |
| ADM-26 decision dialogs | 22 | Suspend note read-only in the confirm (D-P14-72); Restore for Ops and Super admin only (D-P14-73) | `report-case.spec.ts` |
| 38.x shell states and 31.6 session (build marks) | 32 | "Back online" banner and "Reason restored after expiry" (D-P14-74); the 5 s and 20 s slow-action stages on Suspend are not built | `console-states.spec.ts`, `today.spec.ts`, `auth.spec.ts` |

### 38.7 coverage (the five P14 screens)

| Screen | Loading | Empty or cleared | Error | Offline | Forbidden or role | Session ended | Below 1024 |
|---|---|---|---|---|---|---|---|
| ADM-02 Today | `loading.tsx` | `today.spec.ts` all clear | load failed, section failed, refresh failed | `today.spec.ts` | Support frame | `console-states.spec.ts` | `today.spec.ts` |
| ADM-04 People | searching state | before search, no match, filtered empty | search failed, too many | `people.spec.ts` | (all roles) | `console-states.spec.ts` | `people.spec.ts` |
| ADM-21 Reports | `loading.tsx` | cleared, filtered empty, tab empties | load failed, refresh failed | `reports.spec.ts` | held image for Support; unknown role page | `console-states.spec.ts` | `reports.spec.ts` |
| ADM-25 Person record | skeleton under the reason | no rows, no projects | load failed, not found, colleague conflict | `person-record.spec.ts` | Support variant | `console-states.spec.ts` | `person-record.spec.ts` |
| ADM-26 Report case | skeleton under the reason | no note, no history | save failed, not found, colleague conflict | `report-case.spec.ts` | Support variant | `console-states.spec.ts` | `report-case.spec.ts` |

### Tests

- Playwright: `reports.spec.ts` 10, `report-case.spec.ts` 12, `console-states.spec.ts` 6, and the updated `hosts.spec.ts` section check; the whole web suite passes except the three `hosts.spec.ts` host checks that cannot resolve `admin.localhost` from Node on this laptop (unchanged, see 7.6). `verification-routes.ts` forwards the idle warning's `GET /me`.
- Unit: `lib/moderation.test.ts` (4).

### For phase 7.8

- No console screen is left for P14. 7.8 is analytics (P15): the registry and server events.
- The REVIEW rows D-P14-67 to D-P14-75 join the founder's list with D-P14-59 to D-P14-66.

## Phase 7.10 (29 October 2026): sweeps, runbooks, merge, push, builds, records

- **RBAC matrix (P14.7-1, ADMIN-005, ADMIN-020).** `apps/api/test/admin-rbac-matrix.e2e.test.ts` is generated from the running app's route catalogue, so a new admin route joins it at once. All 55 staff routes are called with no session and with a member's app session (both 401 `UNAUTHENTICATED`: the bearer token is ignored in the admin realm), and as ops, support and super admin: a role the route does not allow gets 403 `STAFF_ROLE_REQUIRED`, an allowed role passes the guard. Every staff write from another origin is 403 `CSRF_REJECTED`; every P14 route declares exactly the core matrix roles (08 §5); logout ends the session. ADMIN-020: no admin route reads conversations or messages, and none edits member content. The self-action refusal stays in `admin-account-actions.e2e.test.ts`.
- **Audit coverage (P14.7-2, ADMIN-006, 007, 021).** `admin-audit-coverage.e2e.test.ts`: the 23 audit actions of the matrix and the CLI table are each written by the API and each asserted, with its reason, by a behaviour suite (hide and restore gained their audit assertions in `admin-reports.e2e.test.ts`; `data_request.complete_manual` is proved here); a staff row without a reason is refused; `tatva_app`, `tatva_admin` and `tatva_worker` cannot update or delete audit rows.
- **Runbooks (P14.7-3).** `docs/runbooks/`: index, verification, moderation, suspension, data requests, support, maintenance. Plain English with the console path or the exact `railway ssh` line for each step. **For founder review.**
- **Merge (D-P14-76).** MB-1 to MB-8 and the first-open, Canvas polish, navigation and tab bar releases were already on `origin/main` (38 commits), so the push gate (D-P14-01) was met (D-P14-77). Merged at `3716007`: P14's migrations renumbered to `0022_admin_operations.sql` and `0023_moderation_targets.sql` after `0021_sample_content.sql`; contracts 0.34.0 after the first-open 0.33.0; `IdeaScreen` keeps origin's constants and records C-02 through the route table.
- **OpenAPI.** The generated document had not been regenerated since 7.7 (report subject, `AI-NN` screen ids); CI caught it; regenerated in `aabd3c9`.

### Full check (29 October 2026, after the merge, nothing else running)

| Package | Tests |
|---|---|
| api | 843 |
| mobile | 1460 |
| web (unit) | 263 |
| worker | 99 |
| db | 87 |
| core | 179 |
| contracts | 94 |
| ai, storage, tokens | 12, 6, 4 |

`pnpm check` 36 of 36 tasks. Token lint clean, formatting clean. Playwright: green in CI (web smoke on `aabd3c9`); on this laptop a different handful of specs time out on each run under load and `hosts.spec` cannot resolve `admin.localhost` (environment, D-P14-80).

CI on `aabd3c9`: lint, typecheck, test and build; secret scan; AI evaluation; workflows; web smoke: all success (the test job's first attempt failed on a role-creation race between parallel worker test databases, `pg_authid_rolname_index`, and passed on rerun).

### Staging (29 October 2026)

| Service | Commit | State |
|---|---|---|
| api | `ace3b16` | SUCCESS; pre-deploy log "applied: 0022, 0023" |
| worker | `ace3b16` | SUCCESS |
| web | `ace3b16` | SUCCESS |
| edge | `ace3b16` | SUCCESS |
| edge-admin | `ace3b16` | SUCCESS |

Smoke: `/api/v1/health/ready` ready (database and Valkey up); all 18 Part 7 admin routes signed out 401; a member bearer token on `/admin/dashboard` 401; the console host serves "Sign in · Tatva operations"; Part 6 checks hold (Discover 200, notifications signed out 401). The `3716007` and `aabd3c9` deploys were skipped by Railway because the first CI attempt on each failed (stale OpenAPI, then a worker test race); `ace3b16` deployed after a clean CI.

### Builds

| Platform | Build | Commit | Link |
|---|---|---|---|
| iPhone | TestFlight build **12** (0.2.0), profile `testflight`, auto-submitted (submission `03a1bf7f-ef23-4f90-b4b5-293b26681015`) | `aabd3c9` | `https://expo.dev/accounts/nayanvjha/projects/tatva/builds/f54f3c1e-7f89-4524-bbd3-1149eeb0efe6` |
| Android | Preview APK (0.2.0) | `aabd3c9` | `https://expo.dev/artifacts/eas/HPnY6sbP92LExk47ofkNRYCXdx6rO0ao9ovK0pWGcN8.apk` (build `95cdb223-f77a-483f-ad28-4fa155486d05`) |

Build 11 was the first-open build, so Part 7 is build 12 (the prompt's "build 11" predates it). The EAS `preview` environment still points at staging (`EXPO_PUBLIC_API_BASE_URL` on `edge-staging-32ac`). Neither build needed an Apple or Google sign-in.

### Founder steps

1. Create your own Super admin on staging (`PART-7-TEST-SCRIPT.md`, before you start): needs your Railway SSH key (D-P6-116). Then a second staff account for reinstatement and a support account for G.
2. Walk `phases/PART-7-TEST-SCRIPT.md` on both phones.
3. The ops-day rehearsal (P14.7-4, 12 §8.3): needs a person who is not the developer and your staff account; script in the test script. Not run by Claude.
4. Review the runbooks in `docs/runbooks/`.
5. Confirm the TestFlight submission of build 12 on expo.dev (the CLI cannot read a submission's state).
6. Answer the REVIEW rows: D-P14-01, 04 to 11, 16, 20, 24, 25, 27, 30 to 33, 36, 37, 42, 47 to 49, 54, 57, 60 to 62, 64, 67, 68, 70 to 75, 78, 79; D-P15-01 to 03, 05, 06, 11, 13, 16, 17, 19, 20.
7. Key rotation before production: every staging key stays on staging; production needs its own (deploy.md).

### For Amendment A and Q1

- Staff screens still missing: data requests (ADM-22), audit (ADM-27), settings, break-glass and its weekly review, staff elevation. The CLI covers the first three.
- The RBAC generator is the template for Q1.3: it already walks the route catalogue; extending it to app routes and IDOR checks is the Q1 task.
- Analytics: no dashboard; a00 to a08 are saved SQL run by hand. Amendment A screens (Canvas, Shop, AI) must register their events and screen ids (template 04 section 9).

