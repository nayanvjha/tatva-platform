# Phase MB-6 (content operations, admin and moderation): implementation record

Branch `mb-6-content-admin` on top of MB-5 (`2365ea5`), which contains `main` at `47ab6fc`. Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/07_CONTENT_ADMIN_AND_MODERATION_PROMPT.md`. Built 26 October 2026; not merged, not on staging.

## Scope

| Task | What | Status |
|---|---|---|
| T01 | Inspection: P10 has landed (`reports`, `report_target`), so board reports are built (D-MB6-01); next migration 0018; no P15 dashboard location, so `docs/sql/`; `media.phash_hamming_max` (8) already seeded by MB-2 | DONE |
| T02 | Contracts 0.28.0 to 0.29.0: `content.ts` (`RightsRecord`, `LicenceId`, styles admin, Ideas exclusion and list, removal requests, tag removal), `AdminReviewItem.duplicate_of`, `AdminReviewQuery`, `ReportTarget` `board`, four error codes; changelog; OpenAPI regenerated | DONE `34cd7c5`, OpenAPI in the docs commit |
| T03 | `packages/core/src/content/`: `rightsCompleteness`, `removalDueAt`, `removalOverdue`, `canReportBoard`, NTF-71 to NTF-73 copy; 14 tests; `safety.ts` board target | DONE `34cd7c5`, `f04df54` |
| T04 | Migration `0018_content_operations.sql` (enum values, `removal_requests`, `removed_fingerprints`, grants), Drizzle mirror, five migrator tests | DONE `34cd7c5` |
| T05 | Seed `012_mb6_settings.sql`, settings keys `moderation.rights_ack_hours`, `moderation.rights_resolve_hours`, `features.licensed_content` | DONE `34cd7c5` |
| T06 | Styles admin: list, create, update, publish (writes `taxonomy_versions`), retire with replacement | DONE `f04df54` |
| T07 | Ideas exclusion endpoints, staff Ideas list, NTF-71 | DONE `f04df54` |
| T08 | Duplicate hints in the review queue, `filter=duplicates`; M-08 SQL | DONE `f04df54`; SQL in the docs commit |
| T09 | Rights PATCH; completeness hold in J-12; M-09 SQL | DONE `f04df54`, `caa743c` |
| T10 | Removal requests (create, list, acknowledge, resolve), `removal-purge` media job, `removed_fingerprints` hold in J-12, `removal-sla-sweep` (15 minutes); `overdue_count` in the list for ADM-02 later | DONE `f04df54`, `caa743c` |
| T11 | Board reports through `POST /reports` (P10 branch) | DONE `f04df54` |
| T12 | Tag removal endpoint, NTF-72, audit with the tag name | DONE `f04df54` |
| T13 | Console: Styles, Ideas (exclusion and tag removal), Removal requests, image review Duplicates tab and badge, nav, stub reads, Playwright `content.spec.ts`, vitest `content-screens.test.tsx` | DONE `e94c573`; rights panel deferred (D-MB6-08) |
| T14 | `docs/content/licensed-ingestion.md`, `scripts/content/licence-dry-run.mjs` with 10 tests, J-34 skeleton disabled | DONE; dry run SKIPPED, no keys (D-MB6-14) |
| T15 | `docs/sql/` five queries and README, run on a migrated and seeded scratch database | DONE |
| T16 | This record, D-MB6-01 to D-MB6-15, W1 note section 9, `21/14` AM-029 and AM-072, `00_MASTER_PLAN` AM-094, walk script | DONE |

## Migration and settings

`0018_content_operations.sql`, one transaction:

- Enum values: `report_target` `board`; `moderation_action_type` `ideas_exclude`, `ideas_include` (reserved for P14; MB-6 writes audit rows only).
- New enums `removal_target_kind`, `removal_kind`, `removal_request_status`, `removal_resolution`.
- `removal_requests`: checks for the order reference, due after receipt, note on rejection, resolved fields, acknowledgement and rejection rules; indexes on queue and target; partial unique `(target_kind, target_id, kind) WHERE status <> 'resolved'`.
- `removed_fingerprints (sha256, phash, removal_request_id)`.
- Grants: `tatva_admin` reads and writes requests and inserts fingerprints; `tatva_worker` reads both; `tatva_app` nothing. Plain `CREATE INDEX`.

Seed `012_mb6_settings.sql`: `moderation.rights_ack_hours` 24, `moderation.rights_resolve_hours` 72 (PROPOSED, counsel), `features.licensed_content` `{"enabled": false}`.

## Routes

Admin realm, `/api/v1/admin` (not in the member OpenAPI document; route coverage pins all 14):

| Route | Roles | Reason |
|---|---|---|
| `GET taxonomy/styles` | all staff | none |
| `POST taxonomy/styles`, `PATCH taxonomy/styles/{id}` | ops, super admin (active styles: super admin) | R |
| `POST taxonomy/styles/{id}/publish` | super admin | C1 |
| `POST taxonomy/styles/{id}/retire` | super admin | C2 |
| `POST` and `DELETE portfolio-images/{id}/ideas-exclusion` | ops, super admin | R |
| `GET ideas?state=eligible|excluded&page=` | all staff | none |
| `PATCH files/{id}/rights` | ops, super admin | R |
| `GET removal-requests?status=open|overdue|resolved` | all staff | none |
| `POST removal-requests`, `POST removal-requests/{id}/acknowledge` | ops, super admin | R |
| `POST removal-requests/{id}/resolve` | ops, super admin | C1 |
| `DELETE file-tags/{fileId}/{tagId}` | ops, super admin | R |
| `GET files/review?filter=all|duplicates` (extended) | all staff | none |

Member: `POST /api/v1/reports` accepts `target_type = board`.

## Worker

- J-12 (`process-file.ts`): `holdCheck` flags an upload whose sha256 or near pHash matches `removed_fingerprints`, or a licensed or Tatva-owned file with an incomplete rights record; audit `media.held_on_upload`.
- `removal-purge` (media queue): deletes `display`, `thumb`, `w400`, `w800` and crops from both buckets, keeps the private original, strips `variants`; idempotent; acts only on a request resolved as removed and a removed file.
- `removal-sla-sweep` (maintenance, every 15 minutes): one system audit row per overdue or late-acknowledged request, deduplicated.
- `licence-review-sweep` J-34 (maintenance, daily): exits while `features.licensed_content` is off.

## Console

Styles (Platform), Ideas and Removal requests (Waiting on us), the image review Duplicates tab. Each in the existing list pattern with FilterTabs, DataTable states, ReasonDialog at the route's level, toasts, Support read-only. Overdue is a danger pill with the word. Board reports appear in ADM-21 when P14 builds Reports.

## Tests run

| Command | Result |
|---|---|
| `pnpm check` (Prettier, lint, typecheck, tests, `test:scripts`) | Green: 32 of 32 tasks. api 636 in 67 files (route coverage, MB-6 e2e 12, P10 reports 11), worker 81 in 12 (MB-6 6), web 237 in 13 (content screens 12), mobile 1,208 in 60 suites, core 160, contracts 74, db 62, storage 6, tokens 4; scripts 20 (licence dry run 10) |
| `pnpm --filter @tatva/web build`, then `pnpm exec playwright test e2e/` | 196 passed, 10 skipped, 6 failed: all six `hosts.spec` (`admin.localhost` does not resolve for the request client on this Mac; unchanged since Part 3). `content.spec.ts` 18 of 18 on desktop and mobile |
| `node scripts/content/licence-dry-run.mjs` without keys, and with `APP_ENV=production` | SKIPPED for both sources; production refused with exit 1 |
| `docs/sql/*.sql` on a migrated and seeded scratch database with a small fixture | All five run; M-08 75.00 % on the fixture (2 exact, 1 near of 4), M-09 one licensed file incomplete, none public |
| OpenAPI | Regenerated: `ReportTarget` gains `board` in three places |

Not run: staging, Railway, EAS, TestFlight (D-MB6-15); the live dry run (no keys, D-MB6-14).

Two earlier tests changed meaning with MB-6 and were updated: the P10 contract test and the P10 `POST /reports` e2e both treated `board` as an invalid target; it is valid now, an unknown board answers 404, and `idea` stays invalid.

## Gate (AC-8)

OD-01 option B, design and dry run only. No Pixabay or Openverse key exists, so the dry run was **skipped** and recorded:

```
Licence dry run. This script loads nothing: no image bytes are downloaded and nothing is written to Tatva storage or the database.
SKIPPED: no PIXABAY_API_KEY in the environment. Nothing was requested.
Licence dry run. This script loads nothing: no image bytes are downloaded and nothing is written to Tatva storage or the database.
SKIPPED: no OPENVERSE_TOKEN in the environment. Nothing was requested.
```

The script tests (recorded fixtures, mocked fetch) prove that only search URLs are requested and no image URL is ever fetched, that only commercial licences on the controlled list pass, that the rate limit holds and that production is refused. CSV summary: 0 items, 0 requests, 0 image fetches. No external image was loaded.

## PENDING (human or deploy steps)

1. Merge, staging deploy of migration 0018 and seed 012, and the staging console walk (prompt 07 section 16) with a staff account: list, publish, exclude, rights edit (once a licensed file exists), removal request, tag removal.
2. Rollback rehearsal on staging (previous image against the migrated schema, MIG-05).
3. Counsel: the rights-holder hours (D-MB6-11).
4. pHash threshold measurement (D-MB6-03).
5. Founder: Pixabay and Openverse keys if OD-01 option B is pursued, then the 20-item dry run on staging credentials.

6. A J-12 requeue command for the runbook (removal reversal).

## Rollback

Everything is staff-only or behind `features.licensed_content` (off). The migration is additive; the previous image runs against it. The one destructive action is the removal purge, which deletes public derivatives of a file staff marked removed; a wrong removal is reversed by setting the file back to approved and re-running J-12 derivatives for it. No command for that exists yet (the worker has no requeue CLI); until the runbook gains one, the CTO adds the J-12 job for the file id by hand. Follow-up recorded below.

## Founder walk

Pending merge and W1. Script: `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-6-TEST-SCRIPT.md`. Record the build number, the date, each step's result and screenshots here.
