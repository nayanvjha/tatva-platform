# G-26 record: platform hardening (first slice)

On GitHub `main` after G-25, 26 Nov 2026, in the single Track G session. Migration 0083, seed 089, contracts 0.158.0.

## 1. What was built

- **TD-13 and TD-14 (failures never silent):**
  - `job_failures` (0083): ids only, the error class and code, never the message.
  - One open row per `(queue, job_id)`.
  - `onFinalFailure` (`apps/worker/src/failures.ts`) is used by **every** worker's `failed` handler: ai, media, maintenance, notifications (push), exports (which had none, TD-13) and canvas-export. After the last attempt it writes the row and reports to Sentry tagged with the queue, job and error class. Earlier attempts only log.
- **Console actions** (route matrix row 110):
  - `GET /admin/ops/job-failures` (Ops; readable with the switch off).
  - `POST /admin/ops/job-failures/{id}/retry` and `.../discard` (Ops and super admin, C1 reason, audited `job_failure.retry` and `job_failure.discard`, behind `features.admin_job_failures`, seeded off).
  - A retry puts a job that is still in its queue's failed set back to run (BullMQ `retry`); a job that is gone answers `409 JOB_NOT_RETRYABLE`.
- **TD-12 (worker health):**
  - A heartbeat to Valkey every 30 s (`tatva:worker:heartbeat`, three-interval life).
  - An internal `GET /healthz` listener when `WORKER_HEALTH_PORT` is set: 200 `ready`, or 503 `degraded`, with Valkey, database and the last heartbeat.
  - The Railway setting is written in `docs/deploy.md` and **not applied** (the founder applies it).
- **Runbooks** (TD-66): `queue-failure.md`, `provider-outage.md`, `key-rotation.md` (with the staging Anthropic key expiry on 20 Dec 2026), `storage-restore.md`.
- **TD-69:** `pre-merge-checklist.md` (the local check list while CI is off) and the manual deploy steps in `docs/deploy.md`.

## 2. Tests

- **Worker:** `g26-hardening.test.ts` has 4 tests:
  - The final failure row holds ids only (no URL or text), one per open job, with the Sentry tags.
  - A retried attempt only logs.
  - Id and class filtering.
  - The heartbeat and the health report, ready and degraded.
- **API:** `admin-console.e2e.test.ts`:
  - The list shows to Ops and is refused to support.
  - With the switch off, acting answers 404.
  - A gone job refuses a retry.
  - A discard is audited with its reason.
  - A real failed BullMQ job is retried back to waiting, audited.
- **Coverage:** RBAC 177 routes, audit coverage 31 actions, route coverage.

## 3. Not done (listed)

- **Purge:** BUILT in the gaps pass. A daily job (`apps/worker/src/jobs/job-failures-purge.ts`) deletes handled rows older than `ops.job_failures.retention_days`. Open rows are never purged, so an unseen failure cannot vanish. Test: `apps/worker/test/job-failures-purge.test.ts`.
- **Alerts:** no threshold alerts yet (task 3). They need an alert channel the founder chooses.
- **Queues:** J-36 and J-40 not moved to an `ingest` queue, and the J-23 interval is not re-read (TD-15, TD-16).
- **Rate limits (TD-10):** BUILT in the gaps pass. The twelve routes that start a paid AI run (room analysis, briefs, moodboards and swap, redesigns and revise, workspace generations, prompt assist, references, edits, segments, pro tool drafts) use a strict bucket, so they answer 503 when the rate store is down. Test: `apps/api/test/rate-limit-coverage.test.ts` (TD-10).
- **Code tidy-ups not done:**
  - Shared policies migration (TD-08).
  - OpenAPI register files (TD-09).
  - Generic schema parity test (TD-02).
  - Foreign-key index audit (TD-03): DONE as a report in the gaps pass (`docs/hardening/TD-03-FK-INDEX-AUDIT.md`, query `infra/load/sql/fk-index-audit.sql`). No index migration: indexes on large tables must be built by hand with CONCURRENTLY.
- **Web:** error boundary audit (TD-31, TD-65); leftovers and env tidy (TD-38, TD-39, TD-58, TD-61); jsdom and zod 3 (TD-42).
- **Data safety and local storage:** PITR and Redis state, and the restore drill run (TD-64). The steps are written in `storage-restore.md`; the state must be read from Railway by the founder. Local SeaweedFS repair (TD-70) not done.
- **Console screen:** BUILT in the gaps pass. The Queues page lists the failed jobs waiting for a look, with Retry and Discard (reason required; switch `admin_job_failures`). Test: `apps/web/src/components/admin/g26/job-failures-panel.test.tsx`.
