# G-24 record: credits and usage metering

On GitHub `main` after G-23, 26 Nov 2026, in the single Track G session. Migration 0082, seed 088, contracts 0.156.0.

## 1. Gates

- **MVP-D-002 (payments) is not recorded.** There is no payment code, provider, checkout, webhook, subscription, top-up or payment table. The site pricing page already says there are no paid plans, and the credits page says "Payments are not set up yet." Skipped and listed.
- **D-G-10 (credits model), default applied under 8.1:**
  - Credits are priced per capability.
  - A run is charged only when it ends done with something the member can use.
  - Staff grant credits until payments exist.
- **D-EC-0601:** credits are shown as credits, never as rupees.
- **G-18 (video) was skipped**, so there is no video pricing and no `video_jobs.credits_charged`.

## 2. What was built

- **Migration 0082:**
  - `credit_accounts`: one balance per member, never below zero.
  - `credit_ledger`: grant, revoke, starter, charge and refund rows.
    - Signs are checked, and staff rows need a staff member and a reason.
    - A charge names its run, and `(user_id, idempotency_key)` is unique.
    - UPDATE is refused by a trigger for every role; DELETE is granted only to the deletion worker role.
  - `credit_prices`.
  - `ai_runs.credit_price`, the price shown when the run was asked for.
- **Seed 088:**
  - `features.credits` off. The registry has testingDefault false, so staging testers are not blocked.
  - `credits.starter_grant` 0.
  - `ai.fx.inr_per_usd` 95.71, the Year-1 budget rate, labelled an estimate.
  - Provisional prices, derived by the rule `creditsFromCost` (one credit per ten rupees of estimated provider cost, at least one) from the openai-image adapter's own estimates on 26 Nov 2026:
    - Room redesign: 2.
    - Edit, generate, outpaint, enhance, upscale and plan render: 1 each.
    - Text capabilities are free.
- **TD-22 closed.** The four adapters (`anthropic`, `gemini`, `openai-image`, `fal`) convert at `inrPerUsd()` from `packages/ai/src/fx.ts`. The API gateway (preflight) and the worker (each J-30 run) set it from `ai.fx.inr_per_usd`. 95.71 remains only as the fixture.
- **Gateway** (`createRun`). With credits on, the member's account is locked inside the create transaction. A priced run is refused with `409 INSUFFICIENT_CREDITS` (`details.price`, `available`, `balance`) when the available balance (balance minus the prices of the member's running runs) is short. The price is stored on the run. A starter grant, when set, is given once here.
- **Worker** (`apps/worker/src/ai/credits.ts`). J-30's `finish` transaction charges the stored price once, and only for a run that ends done with something stored (the `nothingMade` rule that also returns the use). The balance is locked, and the charge is capped at the balance, so it never goes below zero.
- **Routes:**
  - `GET /me/credits` (balance, held, available, prices).
  - `GET /me/credits/ledger` (cursor pages; staff notes hidden from members).
  - `GET /admin/credits/{id}` (ops, support and super admin; access reason; audited `credits.view`).
  - `POST /admin/credits/{id}/grants` (super admin; C1; idempotency key; audited `credits.grant` or `credits.revoke`; refused below zero).
  - `GET /admin/credits/prices` (ops and super admin).
  - `PUT /admin/credits/prices/{capability}` (super admin; C1; audited `credits.price_update`).
  - Route matrix rows 105 and 106.
- **Web:**
  - The Studio generate bar shows "Uses 2 credits. You have 3." from the API while credits are on.
  - `/account/credits`: balance, held, history and the payments line, linked from Account.
- **Deletion.** J-10 deletes the ledger and the balance with the account (the deletion-diff seed covers both).

## 3. Tests

- **Database:** append-only, signs, staff reason, one charge per key, balance never below zero, seed prices provisional.
- **Worker** (`g24-credits.test.ts`, 3 tests): charged once on done, nothing on a failed or free run, capped at the balance.
- **API** (`credits.e2e.test.ts`, 5 tests):
  - Balance and ledger.
  - Ops refused a grant; no reason refused.
  - A grant and revoke each with ledger and audit rows; the same idempotency key written once; below zero refused.
  - Staff view with an access reason, audited; members never see the staff note.
  - Prices readable by ops and changeable only by super admin, audited.
  - The gateway refuses a short balance, holds a running price, and stores nothing with credits off.
- **Coverage:** RBAC matrix 171, audit actions 29, route coverage updated.
- **AI:** `fx.test.ts`; the adapter tests pass at the shared rate.
- **Web:** price line tests; Studio workspace suite 220 passed.

## 4. Not done (gaps)

- **Payments and plans** (MVP-D-002).
- **Video pricing** (G-18 skipped).
- **Automatic refunds** on a later takedown: BUILT in the gaps pass. When staff take down the last visible picture of a charged run, `refundRunAfterTakedown` (`apps/api/src/modules/credits/refund.ts`) gives the run's credits back in the same transaction as the takedown, once per run. A run with a picture still visible is not refunded. Test: `apps/api/test/credits.e2e.test.ts` (refund after a takedown).
- **Analytics events:** BUILT in the gaps pass. `credits_charged` is written by the worker with the charge, `credits_refunded` with a takedown refund, and `credits_granted` with a staff grant or revoke and the starter grant. Ids and amounts only. Migration 0084 lets the AI role insert analytics rows (insert only). Tests: `apps/worker/test/g24-credits.test.ts`, `packages/db/src/credits-events-grant.test.ts`.
- **Phone:** no balance chip or price line in the app; needs a build, which the founder asks for.
- **Console:** the credits page was built in G-25 (`/credits`).
- **Reconciliation query:** BUILT in the gaps pass, `infra/load/sql/credit-reconcile.sql` (read only; an empty result means the books agree). Test: `apps/worker/test/credit-reconcile.test.ts`.
- **OpenAPI** register for the credits module: not done.
