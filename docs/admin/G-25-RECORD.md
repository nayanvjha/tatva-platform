# G-25 record: Admin workspace (first slice)

On GitHub `main` after G-24, 26 Nov 2026, in the single Track G session. Contracts 0.157.0; no migration, no seed.

## 1. Decisions (under 8.1)

- **No new switches.** The four new pages are staff-only and read-only, apart from the G-24 credit writes, which are already super-admin only and audited. Nothing reaches a member. So `features.admin_ai_providers` and `features.admin_queues` were not created; `admin_curation` and `admin_analytics` were not built.
- **Queues split with G-26.** Read-only counts here (`GET /admin/ops/queues`). `job_failures`, retry, discard and alerts stay in G-26.
- **AI providers page.** It already exists as the AI settings page and the Feature status page: key present or absent (never the value), adapters built, allowed here, enabled, routes, capabilities, kill switch. G-25 adds the missing spend view instead of a second providers page.
- **Staff management in the console:** not built. This is a stop-and-explain point; the CLI stays.

## 2. What was built

- **Routes** (route matrix rows 107 to 109):
  - `GET /admin/ai/spend` (ops and super admin): the month's runs, done, failed, estimated provider cost, credits charged and pictures sent out of India, by capability. Shown against the envelope and the in-flight reservations, labelled as estimates, not invoices.
  - `GET /admin/ops/queues` (ops and super admin): waiting, running, delayed and failed counts and the oldest wait for media, maintenance, ai, exports and canvas-export. The latest failed jobs show by job name, error class and ids only, never message text. When Valkey is down the answer says "unavailable", not zeros.
  - `GET /admin/audit` (super admin): needs a reason, writes its own `audit.query` row, filters by actor, action, object and dates, and pages by row number.
- **Console pages:**
  - `/ai/spend` and `/ops/queues` (new group "AI and media").
  - `/credits` and `/audit` (new group "People and money").
  - `/credits` shows prices: read-only for ops, editable by super admin with a reason. It also shows one member's credits after an access reason, with the grant or revoke form for super admins.
- **Helpers:** the console client now sends an action reason on reads, and an idempotency key on writes.

## 3. Tests

- **API:** `admin-console.e2e.test.ts` has 4 tests:
  - Spend shows to ops and is refused to support.
  - Queues show to ops and are refused to support.
  - The audit log is super admin only, needs a reason, audits itself and pages correctly.
  - No answer from spend, queues or the AI settings contains a key value from the test environment.
- **Coverage:** RBAC matrix 174 routes, audit coverage (29 actions; `audit.query` already counted), route and rate-limit coverage.
- **Web:** `g25-console.test.tsx` (nav roles, the audit reason gate, prices and the grant form by role); console suites 202 passed.

## 4. Not done (listed)

- **Navigation:** not fully regrouped into the five groups of 14_ADMIN section 2. Two groups were added, and every old URL is unchanged.
- **Missing pages and parts:**
  - Error pages per group.
  - Run monitoring filters: BUILT in the gaps pass (capability, provider, a date range in India time, data left India; `GET /admin/ai/runs`, test in `apps/api/test/ai.e2e.test.ts`). Run detail additions are still open.
  - Video jobs page (G-18 skipped).
  - Homepage curation with the two-person hero publish (`curation_slots`).
  - The all-images list and its moderation queue.
  - Usage analytics.
  - The person record additions.
  - The catalogue "used in" counts.
- **Provider check:** BUILT in the gaps pass. AI settings has a "Check" per set-up provider (`POST /admin/ai/providers/{name}/health`, route matrix row 111, ops and super admin, reason required, audited `ai.provider_health`). It looks one model up with the stored key, sends no prompt, keeps the answer for a minute, and is limited to six a minute per staff member. Test: `apps/api/test/admin-console.e2e.test.ts`.
- **Not run:** Playwright and screenshots.
