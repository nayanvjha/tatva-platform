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
| 7.1 | Data, contracts and pure rules (T01 to T10) | IMPLEMENTED (this record) |
| 7.2 | Today and People API (T11 to T16) | PLANNED |
| 7.3 | Account actions API (T17 to T22) | PLANNED |
| 7.4 | Reports and moderation API (T23 to T30) | PLANNED |
| 7.5 | CLI and maintenance (T31 to T38) | PLANNED |
| 7.6 | Console: Today, People, Person record (T39 to T44) | PLANNED |
| 7.7 | Console: Reports, Report case, console states (T45 to T49) | PLANNED |
| 7.10 | Sweeps, runbooks, deploy, builds, records (T50 to T57) | PLANNED |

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
