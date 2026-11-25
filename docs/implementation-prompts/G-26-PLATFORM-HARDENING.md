# G-26: Platform hardening

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-26-platform-hardening` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-26` |
| Depends on | every G prompt built so far (DONE or SKIPPED with its gate recorded in `00_RUN_ORDER.md`) |
| Gate | none. Railway service settings (health check path, a split worker service, Redis policy) are applied only when the founder asks |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect two or more migrations (`job_failures`; confirmed foreign-key indexes, one concurrent index per file if the runner allows), one seed (settings for retention and alert thresholds), contracts minor bump |
| Flags | none new for members. `features.admin_job_failures` for the console retry and discard actions, seeded off, on for local and staging only |
| Docs to read | `docs/reverse-engineering/TECHNICAL_DEBT.md` (all, section 7 lists the G-26 rows); `docs/13_BACKEND.md` sections 5, 7, 9, 11; `docs/15_QA_DEPLOYMENT.md` sections 2, 5, 8; `docs/database/DATA_MODEL.md` section 10; `docs/api/API_PLAN.md` section 10; `docs/testing/TEST_STRATEGY.md` sections 3, 6; G-25 record (queues split) |

## 1. Objective
Close the debt rows assigned to G-26 so that failures are never silent: every worker queue records final failures in a dead-letter list and Sentry, the worker has a health check and a heartbeat, staff see failed jobs and can retry or discard them, the web reports errors, rate limits fail closed where money is spent, hot foreign keys have indexes, the schema mirror is tested, environment documents are true, and runbooks exist for the four missing cases.

## 2. Inspect first
- Worker: `apps/worker/src/main.ts` (five workers; `failed` handlers on `ai`, `media`, `maintenance`, push near lines 500 to 600; none on `exports`, TD-13; boot-time read of the J-23 interval, TD-16; `maintenance` carries ingest J-36 and J-40, TD-15); `apps/worker/src/queues.ts`; any queues added by G-15 and G-18.
- Rate limits: `apps/api/src/common/rate-limit/rate-limit.service.ts` (`consumeStrict` exists, used by OTP in `apps/api/src/modules/auth/otp.service.ts`), `rate-limit-coverage.test.ts` (TD-10).
- Policies copied per controller (TD-08): grep `const HOMEOWNER =`, `const OPS =` in `apps/api/src/modules/*/*.controller.ts`.
- OpenAPI: `packages/contracts/src/openapi/document.ts` and register files (TD-09).
- Schema mirror: `packages/db/src/schema.ts`, `packages/db/src/ard-engine-schema.test.ts` (TD-02); migrator `packages/db/src/migrator.ts` (one transaction per file; check whether a file can run outside a transaction for `CREATE INDEX CONCURRENTLY`).
- Web errors: whether G-03 added `error.tsx`, `global-error.tsx` and web Sentry (`apps/web/package.json`); finish any gap (TD-31, TD-65).
- Leftovers: `apps/web/src/app/console/(app)/kit/page.tsx`, `apps/web/src/components/wall-studio/WallStart.tsx`, `PLAN_VASTU_ENGINE`, localStorage copies in Plan Studio `store.ts` (TD-38); `apps/web/.env.example` versus `apps/web/src/lib/web-features.ts` `WEB_FLAG_VARS` (TD-39); `apps/mobile/src/lib/boards.ts` legacy `useAppFlags` (TD-58); `apps/mobile/src/app/dev/kit.tsx` and `*Kit.tsx` in release bundles (TD-61).
- Dependencies: jsdom and zod 3 consumers in `pnpm-lock.yaml` (TD-42).
- Docs: `docs/deploy.md` and `apps/worker/.env.example` naming variables no code reads (TD-67); `docs/runbooks/` (TD-66).
- Local env: `infra/local/up.sh` SeaweedFS (TD-70).
- Record: each row's current state before you change it; a row already fixed by an earlier prompt is marked so with the commit.

## 3. Dependencies and gates
- Run only after the earlier prompts are DONE or SKIPPED; hardening code that is still moving wastes work.
- Any change to Railway (health check path, service split, Redis `maxmemory`, PITR) is prepared as a written change list and applied only when the founder asks.
- TD-69 (CI billing off) stays the founder's decision; this prompt writes the local check list only.

## 4. Tasks
1. **`job_failures` table** (`docs/database/DATA_MODEL.md` section 10) and a shared `onFinalFailure` helper used by **every** worker's `failed` handler: after the last attempt, write a row with ids only (never URLs or member text), report to Sentry with the job name and error class, and mark the owning row failed where one exists (TD-13, TD-14). Retention purge by a settings age on `maintenance` (J-09 pattern).
2. **Console actions** (behind `features.admin_job_failures`): `GET /admin/ops/job-failures`, `POST /admin/ops/job-failures/:id/retry`, `POST /admin/ops/job-failures/:id/discard` (STAFF ops, reason, audited), added to the G-25 queues page.
3. **Alerts.** A scheduled check on `maintenance` compares failed counts and oldest waiting age per queue with settings thresholds and sends a Sentry message when crossed (no new vendor). Envelope near-cap alert in the same check.
4. **Worker health (TD-12).** A small internal HTTP listener on the worker (port from env) answering `/healthz` with process up, Valkey reachable, database reachable and last heartbeat per queue; a heartbeat written to Valkey every interval. Document the Railway health check setting; do not apply it.
5. **Ingestion queue (TD-15).** Move J-36 and J-40 to a new `ingest` queue so sweeps and deletion are not delayed. Re-read the J-23 interval on a schedule (TD-16).
6. **Rate limits (TD-10).** AI and video create routes use `consumeStrict` (fail closed); log and alert on Valkey errors. Extend the coverage test to assert strict buckets on those routes.
7. **Shared policies (TD-08).** `apps/api/src/common/access/policies.ts` with `PUBLIC`, `OPTIONAL`, `MEMBER`, `HOMEOWNER`, `STAFF(r)`; migrate controllers touched by Track G and any copy-pasted constants; behaviour unchanged (route coverage test proves it).
8. **OpenAPI (TD-09).** Register files for plans, auth, files, me and every G module still missing one; OpenAPI drift check passes.
9. **Schema parity (TD-02).** A generic test that compares every table and column in `schema.ts` with a migrated database.
10. **Foreign-key indexes (TD-03).** Query live `pg_indexes` on local and staging (read-only query, founder runs it on staging if you have no access), confirm the hot columns listed in `docs/13_BACKEND.md` section 7, add indexes for the confirmed ones; use `CONCURRENTLY` in its own file if the migrator supports it, otherwise record and choose a quiet-hours plan.
11. **Web error reporting.** Confirm every web segment and the console have error boundaries and that a thrown error reaches Sentry (unit test with a test transport); fix gaps left by G-03.
12. **Leftovers and env (TD-38, TD-39, TD-58, TD-61).** Remove or exclude the listed leftovers after their stated release; add missing variables to `apps/web/.env.example`.
13. **Dependencies (TD-42).** Upgrade jsdom; find the zod 3 consumer and record or remove it.
14. **Docs and runbooks (TD-25, TD-66, TD-67, TD-69).** Correct `docs/deploy.md` and `apps/worker/.env.example`; add runbooks `docs/runbooks/queue-failure.md`, `provider-outage.md`, `key-rotation.md` (includes the Anthropic staging key expiry on 20 Dec 2026), `storage-restore.md`; write the local pre-merge check list for when CI billing is off.
15. **Data safety (TD-64).** Record Postgres PITR state and Redis persistence from the Railway dashboard (founder reads them if needed); run a local restore drill from a dump and write the steps.
16. **Local SeaweedFS (TD-70).** Repair `infra/local/up.sh` or pin a working version so storage-bound suites and the full check can run locally; record the result.

Debt rows and where each is handled in this prompt:

| Row | Task |
|---|---|
| TD-02 | 9 |
| TD-03 | 10 |
| TD-08 | 7 |
| TD-09 | 8 |
| TD-10 | 6 |
| TD-12 | 4 |
| TD-13, TD-14 | 1, 2, 3 |
| TD-15, TD-16 | 5 |
| TD-25, TD-66, TD-67, TD-69 (list) | 14 |
| TD-31, TD-65 (web part, if G-03 left gaps) | 11 |
| TD-38, TD-39, TD-58, TD-61 | 12 |
| TD-42 | 13 |
| TD-64 | 15 |
| TD-70 | 16 |

## 5. Front end
- Console: failed jobs list on the queues page with retry and discard (reason dialog), states for empty, unavailable and no permission.
- Web: error pages per segment with a plain message and a way back; no stack traces shown.
- Screens of the console additions at 768 and 1280 px.

## 6. Back end and database
- Migrations: `job_failures`; confirmed FK indexes.
- Routes per `docs/api/API_PLAN.md` section 10 with `STAFF(['ops'])`, rate limits, audit.
- Deletion: `job_failures` holds ids only; purged by age; no J-10 change.

## 7. AI or provider
None. Provider outage handling is documented in the runbook only.

## 8. Security and privacy
- Failure rows and Sentry events hold ids and error classes only; no URLs, prompts, phone numbers or signed links.
- The worker health listener binds to the private network only and reveals no configuration.
- Retry of a failed job re-checks the owning row state first.

## 9. Errors and edge cases
A job fails while its owner deleted the account (discard automatically, row closed); retry of a job whose row is terminal (refused); Sentry unavailable (log and continue); Valkey down (health reports it; AI creates refuse; OTP already fails closed); index creation lock risk on large tables (concurrent or deferred).

## 10. Tests
- Worker: every queue's `failed` handler writes `job_failures` (one test per queue); health endpoint; heartbeat; alert thresholds. `pnpm --filter @tatva/worker test -- failures health`.
- API: `apps/api/test/admin-job-failures.e2e.test.ts`, `admin-queues.e2e.test.ts` (extend), rate-limit strict coverage, route coverage, RBAC and audit. `pnpm --filter @tatva/api test -- admin-job admin-queues rate-limit`.
- DB: schema parity test. `pnpm --filter @tatva/db test -- parity`.
- Web: error boundary and Sentry transport tests. `pnpm --filter @tatva/web test -- error`.
- Then one full `pnpm check` (only one at a time across worktrees), if TD-70 is fixed; otherwise record which suites could not run.

## 11. Acceptance
Done when:
1. Every row assigned to G-26 in the debt register is closed with a commit, or listed with its reason (founder action, deferred).
2. A forced failure on each queue appears in `job_failures`, Sentry (test transport) and the console.
3. The worker health endpoint answers and the Railway setting to apply is written down.
4. Four runbooks exist; `docs/deploy.md` names only variables the code reads.
5. Index decisions are recorded with the `pg_indexes` evidence.

## 12. Out of scope
Row-level security (TD-04); CI billing (TD-69, founder); production setup (G-28); a metrics product; splitting services on Railway without the founder.

## 13. Stop-and-explain points
- A second worker service (for `video` or `exports`) on Railway: new always-on service; write the measured reason and wait.
- Any migration that drops or renames.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-26 row in `docs/implementation-prompts/00_RUN_ORDER.md` and every closed row in `docs/reverse-engineering/TECHNICAL_DEBT.md`. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
