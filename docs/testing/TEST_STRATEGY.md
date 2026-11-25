# Test strategy for Track G

Written 24 Nov 2026. Facts carry paths; **Proposed** marks design. Matrices per module are in `docs/15_QA_DEPLOYMENT.md` sections 3 to 5. No coverage percentage is set as a target: the repository has no measured baseline for one, so expectations are stated as required tests.

## 1. Test layers

| Layer | Tool and location | Runs against | When |
|---|---|---|---|
| Unit | vitest: `packages/*/src/**/*.test.ts`, `apps/api/src/**/*.test.ts`, `apps/worker/src/**/*.test.ts`, `apps/web/src/**/*.test.ts(x)` (jsdom), mobile tests in `apps/mobile` | Pure code; fake timers; no network | Every package check and CI |
| API e2e | vitest `apps/api/test/*.e2e.test.ts`, harness `apps/api/test/harness.ts` boots the real `AppModule` | Real Postgres 16 (fresh migrated database), Valkey (own db index), SeaweedFS S3 on 127.0.0.1:9002 (buckets `tatva-test-private`, `tatva-test-media`) | CI (`fileParallelism: false`, 60 s timeouts) |
| Worker integration | vitest in `apps/worker` with the same services and the `fake` AI adapter | Real queues on Valkey, real storage | CI |
| Web e2e | Playwright `apps/web/e2e/*.spec.ts` against a production build, API calls forwarded to the stateful stub (`e2e/stub-api.ts`) | Stub API | CI (`web-e2e` job) and opt-in suites by env switch (`PLAN_STUDIO_E2E`, `AI_WORKSPACE_E2E` pattern) |
| AI eval | `scripts/ai-eval.mjs`, `apps/api/test/ai/*-eval.test.ts` | `fake` in CI; staging live runs scripted and capped | CI and on demand |
| Scripted staging run | Node scripts like `scripts/plan-beginner-staging-smoke.mjs` (staging host only, PASS, FAIL, SKIP lines, exit 1 on FAIL, never prints secrets) | Staging | When the founder has deployed and asks |
| Phone walk | Founder's iPhone (TestFlight) and the low-end Android phone | Staging | Procedure in `docs/15_QA_DEPLOYMENT.md` section 7; never a laptop simulator |

House rules: one `pnpm check` at a time across all worktrees; run package-scoped checks; never the full turbo check while local SeaweedFS is broken (record if so).

## 2. Gates that already exist and must be extended

`route-coverage.test.ts` (exact surface), `rate-limit-coverage.test.ts`, `admin-audit-coverage.e2e.test.ts`, `admin-rbac-matrix.e2e.test.ts`, `event-coverage.test.ts`, `conventions.e2e.test.ts`, `saved-sql.test.ts`, feature-flag tests (`packages/contracts/src/feature-flags.test.ts`, `apps/api/test/feature-flags.e2e.test.ts`), schema parity (`packages/db/src/ard-engine-schema.test.ts` pattern), `scripts/lint-tokens.mjs`. Every G prompt adds its routes, events, flags and tables to these.

## 3. Coverage expectations per G prompt

| Prompt | Required tests |
|---|---|
| G-01, G-02 | Unit tests per primitive (states, keyboard); lint rule for icon imports; Playwright screenshot baselines of the kit at 360 and 1280 |
| G-03 | Share links open signed out (Playwright); web error reaches Sentry (unit with a test transport); image component tests |
| G-04 | Playwright: every nav link resolves; pricing page shows no invented price; web vitals spec for home |
| G-05 | Migration parity test; API e2e for collection list, filters, cursor stability, licence refusal; unit for facet query builder |
| G-06 | Admin e2e for every route plus RBAC matrix rows and audit rows; ingestion dry-run unit tests |
| G-07, G-08 | Playwright discovery journeys at four widths; mobile unit tests for screens and offline cache |
| G-09 | Licence dry run (`scripts/content/licence-dry-run.mjs`) evidence; every launch image has a licence or AI label (SQL check test) |
| G-10 | API e2e for project access matrix (owner, editor, commenter, viewer, stranger, deleted account); J-10 deletion e2e covering `project_assets`, `project_members` |
| G-11 | Worker tests: mask conversion (golden PNGs), composite keeps outside pixels (`outside_changed_px = 0` on fixtures with fake output that repaints everything), dispatch for every new capability, cancellation between concepts, notes written; API e2e for edit, variation, generate; "not set up" without key |
| G-12 | Playwright Studio journey on stub; phone screens unit tests |
| G-13 | Unit tests for the scene model (ops, fractional z, group transforms, undo); API e2e for op batches and 409 conflicts; Playwright interaction list from `09_CANVAS.md`; performance spec with a large document (size set at build) |
| G-14 | Import e2e from each source; licence and permission refusals |
| G-15 | Export worker tests (PNG, JPG, PDF golden sizes); comments e2e; permissions matrix |
| G-16 | Only if D-G-06 approved: two-client convergence tests on the realtime service, ticket expiry, role enforcement |
| G-17 | Phone unit tests; phone walk |
| G-18 | Port contract tests with a fake video adapter (start, poll states, cancel); MP4 and WebM sniff tests; envelope and quota e2e; reaper for stuck jobs |
| G-19 | ffmpeg determinism test (same input, same output hash within the pinned ffmpeg version); label burn-in check by frame sampling |
| G-20 | Playwright in Chromium captures a short walkthrough of a fixture plan, uploads, worker transcodes, poster exists |
| G-21 | Golden tests for DXF reader (units, layers, blocks), PDF vector reading, confidence bands, provenance; confirm gate refuses measurements until confirmed |
| G-22 | Engine property tests for furniture placement and clearances; Playwright for tape-measure and dimensions; 3D spec extended |
| G-23 | IFC writer tests (entity counts, storeys, hosted openings) and a parse-back with `web-ifc`; XLSX writer opens with the existing reader (`packages/storage/src/sheet.ts`) as a round trip; precision sentence present in every export |
| G-24 | Ledger append-only trigger test; charge on success, no charge on empty failure, refund paths; idempotent charge under retry; concurrent charges cannot go below zero |
| G-25 | RBAC matrix and audit coverage for every page; console screen tests for all states |
| G-26 | Failed handler on every worker writes `job_failures`; worker health endpoint; queue stats e2e |
| G-27 | The journey test (section 4) in three forms |
| G-28 | Release checklist evidence |

## 4. End-to-end journey test

Journey: **Discover, Save, Studio, Variation, Canvas, Video, Export.**

### 4.1 API form (`apps/api/test/journey-g.e2e.test.ts`, Proposed)
1. Seed: one live collection with two licensed items (fixture files through J-12 with `dev_approve` moderation), one homeowner test member with consent, AI routes to `fake`, all G flags on.
2. Discover: `GET /collections`, filter by a style node, `GET /collections/items/:id`; assert licence label present.
3. Save: `POST /collections/items/:id/save` to a new board; then add to a project as an asset.
4. Studio: create a workspace project from the asset; assert `project_assets` row with provenance `collection`.
5. Variation: `POST /workspace/projects/:id/variations` with 2 concepts; run the worker job inline; poll `GET /ai/runs/:id` to `done`; assert two outputs, `credits_charged` written, the original version untouched (file sha256 unchanged).
6. Canvas: create a document in the project, import the kept variation, apply an op batch.
7. Video: create a conventional animation job (zoom) from the variation; run J-51 inline with ffmpeg present in CI; assert an MP4 with a poster and label kind `animation_of_ai`.
8. Export: canvas export PDF; assert file exists and the signed URL serves `application/pdf`.
9. Clean-up: account deletion request, run J-10 and J-15; assert no rows or objects remain for the member.

### 4.2 Web form (`apps/web/e2e/journey-g.spec.ts`)
Same steps through the screens against the stateful stub, at 1440 and 360 wide; asserts visible labels ("Made with AI", video kind label) and that no control is a placeholder (every visible button in the journey leads somewhere).

### 4.3 Staging form (`scripts/journey-staging.mjs`)
Same steps over HTTPS on the staging host only with a test number. Steps needing an absent key print `SKIP not_set_up`. Never prints tokens, codes or signed URLs.

## 5. AI provider failure cases

All run with the fake adapter's failure modes (extend `packages/ai/src/fake.ts` with scripted failures) in worker tests:

| Case | Expected |
|---|---|
| 429 then success | Retries on the ladder (5 s, 20 s, 60 s with fake timers); one run, cost summed |
| 5xx through the ladder | Fallback adapter used; `ai_run_events` shows both; `provider` column shows the fallback |
| Both adapters down | `PROVIDER_UNAVAILABLE`; use returned; no credits charged |
| Timeout past capability deadline | `TIMED_OUT`; no further attempts |
| Policy refusal | `POLICY_BLOCKED`, no retry, no fallback, member message neutral |
| Input rejected | `INPUT_REJECTED`, no retry |
| 401 or 403 | `NO_ADAPTER`; capability shows "not set up" |
| Malformed or oversize response | `EMPTY_OUTPUT` or `oversize` mapping; nothing stored |
| Output wrong size for composite | resized with note, or failed if aspect differs beyond tolerance |
| Video provider never finishes | poll stops at deadline; `TIMED_OUT`; late result discarded |
| Key expiry mid-month | runs fail `NO_ADAPTER`; console health shows red; staged alert |

## 6. Retry and idempotency cases

- Re-delivered BullMQ job for a terminal run returns `skipped` (J-30 rule); for exports a second attempt on `preparing` returns `skipped` (J-25 rule), and G-26's failed handler records it.
- Worker killed mid-run: reaper ends it as `STALE_RUN` and returns the use; credits not charged.
- Same `idempotency-key` twice on a create: one row; concurrent duplicate answers 409 `IDEMPOTENCY_IN_PROGRESS`.
- Credit charge retried: unique `(user_id, idempotency_key)` keeps one ledger row.

## 7. Concurrency cases

- Two creates for the same capability by one member: one wins (`ai_runs_one_active_per_cap_uq`); cross-capability cap `ai.max_active_runs_per_user` under its advisory lock.
- Capability at its concurrency limit: job delayed 3 s, not failed.
- Envelope race: many creates near the cap never exceed it (reservation test exists: `gateway-reserve` unit; extend to video).
- Canvas: two editors change the same element; second gets 409 with current rows; different elements both succeed.
- Project member removed while editing: next op answers 404.

## 8. Large image cases

- 50 megapixel bomb guard (`MAX_INPUT_PIXELS`) refuses; 15 MiB cap refuses; mask larger than base is scaled with note; mask of wrong aspect refused (`MASK_SIZE`).
- Output above `max_long_edge` clamped with note; upscale factor clamped.
- Memory: worker test with the largest allowed image through mask, composite and derivatives records peak RSS (reported, not asserted as a fixed figure until measured).

## 9. Long video cases

- Duration at the setting maximum renders within the capability deadline on CI hardware; above it refused (`VIDEO_TOO_LONG`).
- Capture upload at the size cap accepted; above it refused at `POST /files`.
- Browser capture on a slow device: frame-locked timing gives correct duration (unit test with a fake clock).
- Range requests on a signed URL return `206` from SeaweedFS (API e2e) and must be checked once on the Railway bucket in a staging run.
- Encode memory measured and recorded for the decision on a separate worker service.

## 10. What is not tested automatically

Real provider quality, real latency and real cost (staging scripted runs, capped, recorded); phone performance and feel (phone walks); legal wording (counsel). Each prompt's record names these as skipped with the reason.
