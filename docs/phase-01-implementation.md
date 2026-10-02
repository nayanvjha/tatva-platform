# Phase 1 (P1 Foundation): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P1, §7 M1, §8 A1, §11, §17 days 1 to 5, §22 orders 1 to 5. Updated 2 October 2026 (baseline re-verified from a fresh clone; see "Baseline re-verification").

## Scope

P1 objective: a deployable, secure, observable empty system with all three clients building. Status key: IMPLEMENTED (code, tests, runs locally), PARTIAL, PLANNED (later phase), BLOCKED (needs an outside action), DEFERRED.

| Spec item | Status | Where / why |
|---|---|---|
| Monorepo, strict TypeScript, ESLint, Prettier, Vitest, gitleaks config, CI workflow | IMPLEMENTED | Root config, `.github/workflows/ci.yml`. Runs on GitHub for every push to the private repository `nayanvjha/tatva-platform` (a personal account, not an organisation; see open question 4 in `phase-01-playbook.md`); green on `b656d2c` |
| `.env*` and store credential files cannot be committed; planted secret blocked | IMPLEMENTED | `.gitignore` checked with `git check-ignore` (10 sensitive paths); gitleaks caught a planted key (P1-SEC-01, 2 Oct 2026). `main` protected by a ruleset against force pushes and deletion (D-P1-31) |
| NestJS conventions: env, request id, log redaction, envelope, zod validation, rate limits, idempotency, RBAC guard + coverage test, audit writer, maintenance, health | IMPLEMENTED | `apps/api/src/common`, `apps/api/src/config`; 46 tests at P1; each convention mapped to its test below (request-log redaction test added 2 Oct 2026) |
| Batch M1 migration and seeds | IMPLEMENTED | `packages/db/migrations/0001_foundation.sql` (9 tables from 07 v1.1 §6), `seeds/001_settings_and_notices.sql` (23 settings, 2 placeholder notices); 12 tests on PostgreSQL 16.14 |
| `GET /api/v1/health`, readiness, `GET /api/v1/app/status` | IMPLEMENTED | `apps/api/src/modules/platform` |
| `POST /events` | DEFERRED to P3, not built yet | D-P1-08; one of the two items left in P3 |
| OpenAPI | IMPLEMENTED (document), not served | Generated from the zod contracts to `packages/contracts/openapi/tatva-api.generated.json`; CI fails if it drifts. No public OpenAPI UI (spec lists it as cuttable; staff-only serving arrives with the staff realm) |
| CLI `staff:bootstrap` | IMPLEMENTED | `apps/api/src/cli/staff-bootstrap.ts`, 07 §8.7 |
| Worker with BullMQ | IMPLEMENTED | `apps/worker`: hourly J-09 purge (M1 parts). The notification outbox sweeper needs batch M2 (P3) |
| Web host with host routing (public, admin), admin shell, security headers, cross-host 404 test | IMPLEMENTED | `apps/web`; unit + Playwright. Since P3 the console needs a staff session with two-factor (D-P1-16a) |
| Expo app (expo-router), SecureStore API client, Sentry, theme from tokens, tabs placeholder, calls `GET /app/status` | IMPLEMENTED | `apps/mobile`; 12 Jest tests at P1. A local Android development build (expo prebuild) runs on the Android emulator. The iOS development build fails locally: Expo SDK 57 needs Xcode 26 and this Mac has Xcode 16.4 |
| EAS profiles | IMPLEMENTED (config) | `apps/mobile/eas.json`; values from EAS environment variables |
| EAS development builds on physical Android and iOS devices | BLOCKED | EAS project, Apple Developer and Google Play enrolment (P0) |
| Terraform staging and production (VPC without NAT, EC2 t4g + SSM + IMDSv2, private RDS 16 with PITR and forced TLS, S3 + CloudFront OAC, ECR, GitHub OIDC, Secrets Manager, CloudTrail, alarms, Route 53) | IMPLEMENTED (validated in CI), apply BLOCKED | `infra/terraform` (D-P1-27); apply needs the AWS account owner and domains (D-P1-24) |
| Release images (arm64) | IMPLEMENTED | `.github/workflows/images.yml`: amd64 smoke (non-root, production defaults, no env files, migrate, seed, api ready, worker started, web on both hosts) and arm64 builds; root `.dockerignore` (D-P1-26) |
| CI/CD deploy to staging, promote to production | IMPLEMENTED (workflows), not run: BLOCKED on AWS | `deploy-staging.yml`, `promote-production.yml`, `.github/scripts/deploy-via-ssm.sh`, `infra/compose/deploy.sh`; inert until `STAGING_ENABLED` / `PRODUCTION_ENABLED` (D-P1-30, `docs/deploy.md`) |
| EAS build job | IMPLEMENTED (manual workflow), inert until `EXPO_TOKEN` | `.github/workflows/eas-build.yml` |
| AWS root MFA, SSO, budgets; SSM; IMDSv2 | BLOCKED | Founder AWS account |
| Push the parked `tatva-app` to a private remote | BLOCKED | Founder action (D-P1-25) |

Design system and components beyond what the shells need are P2 by the plan; the brief's list of UI primitives is therefore partly built (see `design-system.md`).

## What was implemented

**API (`apps/api`).** Request pipeline: request id (UUID kept or generated, echoed, bound to logs and audit) → Helmet (CSP `default-src 'none'`, frame deny, nosniff, HSTS when deployed) → default `Cache-Control: no-store` → JSON-only bodies (415) → 64 KB JSON parser mapped to 413 / `MALFORMED_JSON` → guards in order: route template (logs), maintenance, access, rate limit → zod validation with V-2 normalisation → handler → one exception filter writing the 08 §1.8 envelope (404 and 405 with `Allow`, 5xx to Sentry without details). Global prefix `/api/v1`; admin realm prefix `/api/v1/admin` is enforced by the access guard's realm check. Logs are pino JSON with allow-listed fields and route templates. Services ready for P3: `IdempotencyService` (key in the same transaction, replay, mismatch 422, concurrent duplicate serialised), `AuditService` (append-only rows, personal values redacted, request id), `SettingsService` (≤ 60 s cache), `RateLimitService` (Valkey token bucket).

**Database (`packages/db`).** Tables: `users`, `user_roles`, `staff`, `staff_sessions`, `legal_notices`, `audit_log`, `settings`, `analytics_events`, `idempotency_keys`; 10 enum types; `set_updated_at()` triggers; `audit_log` append-only trigger; group roles and grants. Runner with advisory lock, one transaction per file and checksum refusal of edited migrations.

**Worker (`apps/worker`).** Job scheduler `j09-purge` (hourly, UTC): deletes expired idempotency keys and `pending_consent` users older than 24 hours.

**Web (`apps/web`).** `src/proxy.ts` picks the surface from `Host` (unknown hosts 404) and rewrites into `/site` or `/console`, so cross-host paths cannot resolve; per-request nonce CSP, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex` until launch, HSTS when deployed. Public shell and holding page; admin console shell (SideNav, drawer below 1024 px) with honest "not built yet" states; `/healthz`.

**App (`apps/mobile`).** Root layout loads Spectral and IBM Plex Sans behind the splash screen, initialises Sentry when a DSN is set, and gates the app on `GET /app/status` (maintenance screen, cannot-reach screen with the error code, retry). Guest tabs Discover and Sign in; the Sign in tab shows live server time from the API. API client with bearer token from SecureStore, request id, safe retry, envelope errors and contract validation.

## Files

Created (all new; the repository did not exist): see `git status` in `tatva-platform/` (about 180 source, config and document files plus fonts and brand PNGs). Main entry points:

- `apps/api/src/main.ts`, `app.module.ts`, `app.factory.ts`, `common/**`, `modules/platform/**`, `modules/settings/**`, `cli/staff-bootstrap.ts`, `test/**`
- `apps/worker/src/main.ts`, `jobs/purge.ts`
- `apps/web/src/proxy.ts`, `src/app/**`, `src/components/**`, `src/lib/**`, `e2e/hosts.spec.ts`
- `apps/mobile/app.config.ts`, `eas.json`, `src/app/**`, `src/components/**`, `src/lib/**`, `src/theme/index.ts`, `.maestro/smoke.yaml`
- `packages/contracts/src/**`, `packages/db/{migrations,seeds,src}/**`, `packages/core/src/**`, `packages/tokens/**`
- `.github/workflows/ci.yml`, `infra/local/*.sh`, `infra/compose/*`, `scripts/clean-brand-png.py`

Modified outside the repository: none. `tatva-app`, `tatva-website`, `TATVA-DESIGN` and `TATVA-DOCS` were read only.

## APIs

| Method | Path | Auth | Rate limit | Response | Errors |
|---|---|---|---|---|---|
| GET | `/api/v1/health` | none | exempt | `{ status: "ok" }` | none |
| GET | `/api/v1/health/ready` | none | exempt | `HealthReady` (200 or 503) | none |
| GET | `/api/v1/app/status` | none; never blocked by maintenance | L-30 | `AppStatus`, `Cache-Control: public, max-age=30` | 429, 500 |

Every other path: 404 `NOT_FOUND` or 405 `METHOD_NOT_ALLOWED`. Contract: `packages/contracts` (+ generated OpenAPI).

## Tests

| Workspace | Tests | What they prove |
|---|---|---|
| `@tatva/tokens` | 4 | Generated theme matches the JSON; CSS colours equal JSON colours |
| `@tatva/contracts` | 7 | Error catalogue statuses; strict schemas; OpenAPI paths |
| `@tatva/core` | 3 | UUID v4; idempotency key reuse per action |
| `@tatva/db` | 12 | M1 applies once; edited migrations refused; Drizzle mirror equals DB columns; seeds idempotent; append-only audit; key CHECKs |
| `@tatva/api` | 46 | Health, readiness, app status contract, request ids, security headers, 404/405, validation (no value echo), 415, 413, malformed JSON, fail-closed access, 401 for session and staff routes, hidden 500 details, rate limits (explicit, settings default, Valkey down), maintenance (503 + Retry-After, exemptions, staff realm unaffected), route coverage, idempotency (replay, mismatch, rollback, concurrency), audit (redaction, rollback), env validation, normalisation, log serializer, staff bootstrap |
| `@tatva/worker` | 2 | J-09 purge removes only what it should; idempotent |
| `@tatva/web` | 4 unit + 11 Playwright (1 skipped by design) | Host routing, CSP; both hosts in desktop and mobile Chromium; drawer focus handling |
| `@tatva/mobile` | 12 | Theme mapping; API client headers, bearer, envelope errors, contract rejection, GET-only retry with the same request id; config https rule; SecureStore; components |

## Verification

- `pnpm turbo run build lint typecheck test` across all eight workspaces: passing (after one lint fix in a mobile test).
- API run locally against PostgreSQL 16.14 and Valkey 9.1: endpoints answer as specified; logs show route templates only.
- Worker run locally: scheduler registered in Valkey, graceful SIGTERM stop.
- Web run locally (`next start`), visual QA in the browser at 375, 768 and 1440 px on both hosts.
- App: local Android development build ran on the Android emulator. iOS simulator build not possible on this Mac (Xcode 16.4; Expo SDK 57 needs Xcode 26).

## Visual QA findings fixed

1. Brand PNGs carried an alpha haze that showed as a grey box on ivory: cleaned (D-P1-17).
2. Router prefetches skipped the host rewrite and 404ed: proxy now runs for every page request.
3. Public header did not align with the centred content column at 1440 px: one shared column.
4. Unknown public paths rendered the bare root 404: catch-all renders the public-shell 404.
5. Focus was lost when closing the admin drawer after the background became inert: focus returns after the state update (caught by Playwright).
6. `upgrade-insecure-requests` would break plain-HTTP local assets: only when deployed.

## Known limitations

- App fonts load at runtime (D-P1-19). The app icon is generated from the raster symbol in P2 (D-P2-04, a vector logo is still needed).
- Terraform, deploy pipelines, EAS cloud builds and device installs are blocked on accounts (see Scope).
- Sessions (P3) and the staff-gated console (D-P1-16a) were added after P1; the limitations about them recorded at P1 no longer apply.

## Next phase dependencies

P3 needs: MSG91 account and DLT templates (production OTP), the counsel-approved notices (placeholders are seeded), the founder's choice of the first super admin email (for `staff:bootstrap`), and the contract additions `min_supported_version` / `latest_version` on `GET /app/status` and `POST /me/devices` (P11).

## P1 exit status (2 October 2026)

| Exit criterion (spec §2) | Status | Unblocked by |
|---|---|---|
| A merge deploys API and web to staging | NOT MET | Everything that needs no account is written and checked (Terraform, images, workflows). Founder: AWS account (root MFA, SSO, budgets), domains, alarm email; then P1-PROMPT-11, 12, 13 |
| An EAS development build installs on an Android and an iOS device | PARTLY MET | EAS builds succeed for Android and the iOS simulator, and the iOS simulator build runs against the API. Remaining: install the Android build on a physical phone (founder), and an iOS device build after Apple Developer enrolment |

| Blocked item | Owner | Next prompt |
|---|---|---|
| Terraform apply (staging, then production in week 3) | Founder (AWS account, domains), then agent | P1-PROMPT-11, 15 |
| First staging deploy, live deploy and rollback proof | Founder (AWS), then agent | P1-PROMPT-12, 13 |
| EAS build workflow in CI | Founder: Expo access token as the `EXPO_TOKEN` secret, then `EAS_ENABLED=true` | P1-PROMPT-14 |
| iOS development build on a device | Founder: Apple Developer enrolment | P1-PROMPT-14 |
| Expo organisation account (move `@nayanvjha/tatva` before store builds) | Founder | D-P1-32 |
| AWS root MFA, SSO, budgets | Founder | P1-PROMPT-11 |
| Push the parked `tatva-app` to a private remote | Founder | D-P1-25 |

## Baseline re-verification (2 October 2026)

Fresh clone of `nayanvjha/tatva-platform` at `b656d2c` into a scratch directory, no `.env` files, local PostgreSQL 16 (5433) and Valkey (6380).

| Step | Result | Duration |
|---|---|---|
| `pnpm install --frozen-lockfile` | Pass | 140 s |
| `pnpm turbo run build lint typecheck test` (first run, cold caches) | **Fail**: 2 mobile tests timed out at 20 s (`delete-account.test.tsx`, `account-screens.test.tsx`; each file took about 360 s under full parallel load); turbo then stopped the API tests | 430 s |
| `vitest run` in `apps/api` alone | Pass, 101 tests | 49 s |
| `jest` in `apps/mobile` alone | Pass, 38 tests | 69 s |
| `pnpm turbo run build lint typecheck test --force` (second run, Jest cache warm) | Pass, 31 of 31 tasks | 285 s |
| `pnpm format:check` | Pass | 7 s |
| `node scripts/lint-tokens.mjs` | Pass | under 1 s |
| OpenAPI regenerate + `git diff --exit-code` | Pass, no drift | 2 s |
| `pnpm --filter @tatva/web build && e2e` | Pass, 25 passed, 1 skipped by design | 32 s |

Finding: the mobile screen tests are load-sensitive on a cold Jest transform cache. GitHub CI is green, but a fresh local full run can fail. Not fixed here (documentation-only task); proposed follow-up: run the mobile Jest task with limited workers or give the first render a warm-up, then re-run from a fresh clone.

## P1 execution (2 October 2026)

Prompts from `phase-01-playbook.md`, run in order.

| Prompt | Result | Evidence |
|---|---|---|
| 01 Baseline | Done | Fresh-clone pipeline (see Baseline re-verification); stale rows corrected |
| 02 Repository and secrets | Done | Planted key caught (`generic-api-key`); 10 sensitive paths ignored; ruleset `protect-main` created (no force push, no deletion) |
| 03 API, database, CLI | Done | Convention-to-test map below; endpoints answer; a phone number in a query string does not reach the log |
| 04 Worker | Done | `j09-purge` and `j10-deletion` schedulers registered in Valkey; SIGTERM logs "worker stopping" and exits |
| 05 Web host | Done | Nonce CSP, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`, nosniff on both hosts; admin paths 404 on the public host; public paths redirect to sign-in on the admin host; unknown host 404; no console errors at 375, 768 and desktop widths |
| 06 App foundation | Done (iOS local build blocked) | 38 Jest tests; token in SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, no AsyncStorage; no dev OTP code, Firebase or signing files tracked; Xcode 16.4 (Expo SDK 57 needs 26). No phone connected over adb, so the device step moved to the EAS build (prompt 14). Jest limited to two workers (D-P1-33) |
| 07 Release images | Done | `images.yml` green: smoke and arm64 builds for api, worker, web |
| 08 Terraform staging | Done (authored, validated) | `terraform validate` green locally and in the CI `infra` job |
| 09 Deploy workflows | Done (authored) | actionlint and shellcheck green; `deploy-staging` fires after `ci` and skips while `STAGING_ENABLED` is unset |
| 10 Terraform production | Done (authored, validated) | Same checks |
| 11 Staging apply | **BLOCKED** | No AWS account access on this machine (no AWS CLI profile); founder: account, domains |
| 12 Staging bring-up | **BLOCKED** | Needs 11 |
| 13 Live deploy and rollback | **BLOCKED** | Needs 12 |
| 14 EAS development builds | Done for Android (build) and the iOS simulator (build and run); iOS device BLOCKED | See "EAS development builds" |
| 15 Production and restore rehearsal | **BLOCKED** | Needs 13 and the week-3 schedule (spec §23) |
| 16 Exit verification | Done: exit criteria not met | See P1 exit status |

### Convention-to-test map (P1-PROMPT-03)

| Convention | Proving test |
|---|---|
| Environment validation, names only, TLS in deployed environments, `dev_log` refused outside local and test | `apps/api/src/config/env.test.ts` |
| Request id kept or replaced | `test/platform.e2e.test.ts` "keeps a valid inbound X-Request-Id" |
| Log redaction: request logs | `src/common/logging/logger.test.ts` "record the route template, method and status only" |
| Log redaction: database errors | same file, "drops query, parameters and detail" |
| Error envelope, 404, 405, hidden 500 details | `test/platform.e2e.test.ts`, `test/conventions.e2e.test.ts` "hides internal and database details" |
| Validation (rule names only, 413, 415, malformed JSON, normalisation) | `test/conventions.e2e.test.ts`, `src/common/validation/normalise.test.ts` |
| Rate limits (explicit, default L-30, Valkey down) | `test/conventions.e2e.test.ts` "rate limits" |
| Idempotency (replay, mismatch, rollback, concurrency) | `test/idempotency-audit.test.ts` |
| Fail-closed access guard and route coverage | `test/conventions.e2e.test.ts` "fails closed with 500", `test/route-coverage.test.ts` |
| Audit append-only and redaction | `test/idempotency-audit.test.ts`, `packages/db/src/migrator.test.ts` "makes audit_log append-only" |
| Maintenance (503, Retry-After, exemptions) | `test/maintenance.e2e.test.ts` |
| Health and readiness | `test/platform.e2e.test.ts` |
| Migration checksum refusal, Drizzle drift, seeds idempotent | `packages/db/src/migrator.test.ts` |
| `staff:bootstrap` | `test/staff-bootstrap.test.ts` |

### EAS development builds (P1-PROMPT-14)

| Build | Result |
|---|---|
| Project | `@nayanvjha/tatva` (id in the EAS and GitHub variable `EAS_PROJECT_ID`, D-P1-32); Android keystore generated and held by EAS |
| First attempts | Failed reading the app config on EAS: `app.config.ts` imported the built `@tatva/tokens`, which does not exist before the workspace builds. Fixed by reading the page colour from the source tokens (`159c695`); `eas-build-post-install` builds the workspace packages for JS bundles |
| Android `development` | Finished: build `13975c31-96ac-4d26-8424-b249813b1cad` (APK on EAS). Not yet installed on a physical phone |
| iOS `development-simulator` | Finished: build `a7a53466-1034-4c94-bd57-d7d937af061c`. Installed on the iOS 18.6 simulator (minimum iOS 16.4) and run against the local API: guest tabs render, the Sign in tab shows "Connected to Tatva. Server time ... IST." |
| Defect found and fixed | The first simulator run showed "Tatva could not start" (code UNKNOWN): React Native has no Web Crypto, so `uuidV4` threw before the first request. `expo-crypto` now installs `crypto.getRandomValues` and `crypto.randomUUID` first thing in the root layout (`c02fadc`, with a test). This affected every device; Jest never saw it because Node has Web Crypto |
| iOS physical device | BLOCKED: Apple Developer enrolment |
