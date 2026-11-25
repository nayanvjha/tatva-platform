# G-24: Credits, plans and usage metering

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-24-credits-and-plans` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-24` |
| Depends on | G-11 (image capabilities, `ai_runs.credits_charged`, price settings), G-18 (video jobs and `image_to_video`) |
| Gate | **MVP-D-002** (payments). Until it is recorded, build **no payment code**: no checkout, no provider SDK, no webhook, no `subscriptions` or `payment_events` tables. **D-G-10** credits model (DEFAULT: credits per capability priced from `ai_runs.cost_paise`; staff grants until payments) |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect one migration (`credit_accounts`, `credit_ledger` with append-only trigger, `credit_prices`), one seed (prices, flags, settings for exchange rate and price lines), contracts minor bump |
| Flags | `features.credits` (balance, charging, staff grants), seeded off, on for local and staging only. `features.billing_plans` is not created until MVP-D-002 |
| Docs to read | `docs/database/DATA_MODEL.md` sections 3, 7, 12; `docs/api/API_PLAN.md` sections 1, 8; `docs/13_BACKEND.md` sections 2, 9, 10; `docs/14_ADMIN.md` sections 7, 11; `docs/10_IMAGE_ENGINE.md` section 8 (prices); `docs/11_ANIMATION_VIDEO.md` section 11; `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md`; `docs/testing/TEST_STRATEGY.md` sections 3, 6, 7; TD-22 |

## 1. Objective
Every member has a credit balance. AI image and video runs cost credits priced per capability from real run costs kept in settings; a run that stores nothing charges nothing; a failed run after a charge is refunded automatically. Staff with the right role grant or revoke credits with a reason, and every change is an append-only ledger row. Members see their balance, the price before they submit, and their history. Plans and top-ups wait for payments (MVP-D-002).

## 2. Inspect first
- Cost today: adapter `estimate()` price tables at a hard-coded 95.71 INR per USD in `packages/ai/src/anthropic.ts`, `gemini.ts`, `openai-image.ts`, `fal.ts` (TD-22); `ai_runs.cost_paise` is that estimate.
- Gateway: `apps/api/src/modules/ai/gateway.service.ts` (envelope `ai.envelope_paise_month`, reservations `reserved_paise`, quota `ai.limits`, one active per capability, advisory lock); `gateway-reserve.test.ts`.
- Worker completion: `apps/worker/src/ai/run.ts` (where a run becomes `done` or `failed`, and where outputs are stored), J-42 reaper `ai/reaper.ts`.
- G-11 and G-18 records: whether `ai_runs.credits_charged` and `video_jobs.credits_charged` exist, and where `ai.prices` lives if G-11 moved prices to settings.
- Audit: `apps/api/src/common/audit/audit.service.ts` (staff writes need a reason), `audit_log_append_only` trigger in `packages/db/migrations/0001_foundation.sql`.
- Idempotency: `apps/api/src/common/idempotency/idempotency.service.ts`.
- Cost query: `infra/load/sql/ai-cost.sql`.
- Staff roles: `ops`, `support`, `super_admin` (`apps/web/src/components/admin/nav.ts`).
- Record: the exact transaction where a run is marked done, so the charge can join it; MVP-D-002 state; D-EC-0601 state.

## 3. Dependencies and gates
- Stop if G-11 or G-18 is not DONE; if only G-18 is missing, build image pricing and list video pricing.
- MVP-D-002 not recorded: skip plans, subscriptions, top-ups, payment events and any rupee price for credits; the plans page says "Payments are not set up yet". List as skipped.
- D-EC-0601 (prices to homeowners): credits are shown as credits, never as rupees.
- Kinds B and C video (G-19, G-20): free or a small fixed credit price under D-G-10; default free with limits; record.

## 4. Tasks
1. **Settings for prices (TD-22).** Move the USD price lines and the exchange rate into settings (`ai.prices` with source and read date per line, `ai.fx.inr_per_usd` with source and date); adapters read them through the registry; the hard-coded constant remains only as a test fixture. Values come from vendor pages on the build date with the URL and date in the seed comment, or stay as the current code values labelled "estimate".
2. **Migration** exactly as `docs/database/DATA_MODEL.md` section 7 for `credit_accounts`, `credit_ledger` (append-only trigger like `audit_log_append_only`; unique `(user_id, idempotency_key)`; grant and revoke need staff and reason) and `credit_prices`.
3. **Credit price per capability** in `credit_prices`, derived by a documented rule from the capability's typical `cost_paise` (for example a rounded multiple); the rule and its inputs written in the seed comment. No figure is invented: if no live run cost exists, the price is marked "provisional" in the console.
4. **Check before create.** The gateway refuses a create when balance is below the capability's price (`409 INSUFFICIENT_CREDITS` with price and balance in details), alongside the existing envelope and quota checks.
5. **Charge on success.** In the same transaction that marks a run or video job done with stored outputs, write a `charge` ledger row and set `credits_charged`; balance never goes below zero (check constraint plus row lock).
6. **No charge on empty failure; refund on late failure.** Failed, cancelled with nothing stored, or reaped runs charge nothing; a run charged then invalidated (for example output purged by a takedown within the refund window) gets a `refund` row.
7. **Regenerate rules.** AI regenerations charge again (shown before submit); conventional animation and walkthrough follow the D-G-10 default.
8. **Member routes** `GET /me/credits`, `GET /me/credits/ledger` (cursor pagination).
9. **Staff routes** `GET /admin/credits/:userId` (ops, support), `POST /admin/credits/:userId/grants` (super admin only, reason required, audited `credits.grant` and `credits.revoke`), `GET|PUT /admin/credits/prices` (ops read, super admin write, audited).
10. **Starter grant.** Optional setting for a one-time grant on first AI use, off by default; the founder sets the amount.
11. **Reconciliation query** `infra/load/sql/credit-reconcile.sql`: month spend by capability from `ai_runs.cost_paise` against credits charged, for comparison with provider invoices (run by hand).
12. **Events** `credits_charged`, `credits_refunded`, `credits_granted` (ids only).

Files likely touched (confirm in section 2; names are proposals):
- `packages/db/migrations/<next>_credits.sql` (tables and trigger); `schema.ts` mirror; seed for prices, exchange rate and flags.
- `packages/ai/src/anthropic.ts`, `gemini.ts`, `openai-image.ts`, `fal.ts`, `registry.ts` (prices from settings).
- `apps/api/src/modules/credits/` (member and admin controllers, service), `apps/api/src/modules/ai/gateway.service.ts` (balance check).
- `apps/worker/src/ai/run.ts`, the video completion path from G-18, `ai/reaper.ts`, `jobs/deletion.ts`.
- `packages/contracts/src/credits.ts`, `errors.ts`, `events.ts`, OpenAPI register.
- Web and phone: balance chip, price line, history page; console person credit panel and prices page.
- `infra/load/sql/credit-reconcile.sql`.

## 5. Front end
- Web and phone: balance chip in the account area and in Studio and video panels; price line on every AI submit ("Uses {price} credits. You have {balance}.", both from the API, never hard-coded); history page with kind, amount, date and the run it belongs to.
- Insufficient credits: plain message and what to do ("Ask Tatva support for more credits" until payments exist).
- Plans page: "Payments are not set up yet." No fake checkout, no price table.
- Console (minimal here; the full page is G-25): credit panel on the person record and a prices page.
- Screens at 375, 768, 1280 px; phone screens checked on the founder's devices.

## 6. Back end and database
- Tables and trigger per section 4. Indexes `(user_id, created_at DESC)` on the ledger.
- Policies: `MEMBER` for `/me/credits*`; `STAFF(['ops','support'])` read; `STAFF([])` (super admin) for grants and price writes.
- Rate limits: `credits.read`, `admin.credits.grant`.
- Deletion: J-10 deletes `credit_accounts` and `credit_ledger` with the account (`docs/database/DATA_MODEL.md` section 12); the append-only trigger must allow the deletion job's role only (pattern from other append-only tables; record the mechanism).
- Route coverage, `admin-rbac-matrix.e2e.test.ts`, `admin-audit-coverage.e2e.test.ts`, OpenAPI register.

## 7. AI or provider
No new provider. Costs come from adapters' estimates in settings. No payment provider in this prompt.

## 8. Security and privacy
- Ledger is append-only; corrections are new rows.
- Grants need super admin and a reason; every staff write is audited.
- Members see only their own ledger; staff reads of a person's ledger go through the existing access-reason header.
- No card, bank or UPI data anywhere.

## 9. Errors and edge cases
Two creates race on a low balance (row lock; one refused); worker retries a completion (unique idempotency key keeps one charge); run done but output storage failed (no charge); price changed between quote and completion (charge the price shown at create, stored on the run); account deletion mid-run (run cancelled, no charge); negative grant larger than balance (refused).

## 10. Tests
- DB: append-only trigger test; constraint tests. `pnpm --filter @tatva/db test -- credit`.
- API: `apps/api/test/credits.e2e.test.ts` (balance, ledger, insufficient credits, staff grants with RBAC and audit, price edits). `pnpm --filter @tatva/api test -- credits`.
- Worker: charge on success, no charge on empty failure, refund path, idempotent charge under retry, concurrent charges cannot go below zero. `pnpm --filter @tatva/worker test -- credits`.
- AI: adapters read prices from settings; fixture fallback. `pnpm --filter @tatva/ai test -- estimate`.
- Web and mobile unit tests for the balance chip and price line.

## 11. Acceptance
Done when:
1. A fake image run and a fake video run each charge the listed credits once, and a failed run charges nothing.
2. Staff grants appear in the ledger and the audit log with a reason; non-super-admin staff are refused.
3. Adapters no longer hold a hard-coded exchange rate outside tests (TD-22 closed).
4. Plans page shows "Payments are not set up yet."
5. Phone walk (after the founder asks for a build): sign in with a test number; open Studio; see the balance and the price line; run a variation (or see "not set up yet"); open credit history and find the row.
6. Screenshots at 375, 768 and 1280 px.

## 12. Out of scope
Payments, subscriptions, top-ups, invoices, GST (MVP-D-002); rupee prices to homeowners (D-EC-0601); the full console credits page (G-25); referral credits.

## 13. Stop-and-explain points
- **Payments:** no payment code, provider or table until MVP-D-002 is recorded.
- Changing the D-G-10 model (for example per-token billing) needs the founder.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-24 row in `docs/implementation-prompts/00_RUN_ORDER.md` (payments listed as skipped on MVP-D-002) and TD-22 state. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
