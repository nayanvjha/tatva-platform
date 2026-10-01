# Phase 1 (P1 Foundation): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P1, §7 M1, §8 A1, §11, §17 days 1 to 5, §22 orders 1 to 5. Updated 2 October 2026 (baseline re-verified from a fresh clone; see "Baseline re-verification").

## Scope

P1 objective: a deployable, secure, observable empty system with all three clients building. Status key: IMPLEMENTED (code, tests, runs locally), PARTIAL, PLANNED (later phase), BLOCKED (needs an outside action), DEFERRED.

| Spec item | Status | Where / why |
|---|---|---|
| Monorepo, strict TypeScript, ESLint, Prettier, Vitest, gitleaks config, CI workflow | IMPLEMENTED | Root config, `.github/workflows/ci.yml`. Runs on GitHub for every push to the private repository `nayanvjha/tatva-platform` (a personal account, not an organisation; see open question 4 in `phase-01-playbook.md`); green on `b656d2c` |
| `.env*` and store credential files cannot be committed; planted secret blocked | IMPLEMENTED | `.gitignore` checked with `git check-ignore`; gitleaks found both planted secrets in a test file and nothing in the source |
| NestJS conventions: env, request id, log redaction, envelope, zod validation, rate limits, idempotency, RBAC guard + coverage test, audit writer, maintenance, health | IMPLEMENTED | `apps/api/src/common`, `apps/api/src/config`; 46 tests |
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
| Terraform staging (VPC, EC2 t4g + SSM, RDS 16 with PITR, S3, CloudFront, ECR, OIDC, Secrets Manager, CloudTrail, Route 53, ACM) | BLOCKED | AWS account owner and domains (D-P1-24) |
| CI/CD deploy to staging, promote to production, EAS build job | BLOCKED | Same; `infra/compose` (Compose, Caddy, Dockerfiles) is written and `docker compose config` validates, images not built (no Docker engine on this machine) |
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
| A merge deploys API and web to staging | NOT MET | Founder: AWS account (root MFA, SSO, budgets) and domains; then P1-PROMPT-08, 09, 11, 12, 13 |
| An EAS development build installs on an Android and an iOS device | NOT MET | Founder: EAS project; Apple Developer enrolment (iOS device) or Xcode 26 (local iOS); then P1-PROMPT-14 |

| Blocked item | Owner | Next prompt |
|---|---|---|
| Terraform staging and production | Founder (AWS account, domains), then agent | P1-PROMPT-08 and 10 (authoring can start now), 11, 15 |
| CI/CD deploy to staging, promote to production | Founder (AWS), then agent | P1-PROMPT-09 (authoring can start now), 12, 13 |
| Release images | Agent (no account needed) | P1-PROMPT-07 |
| EAS development builds and EAS build job | Founder (EAS project, Apple and Google enrolment) | P1-PROMPT-14 |
| AWS root MFA, SSO, budgets; SSM; IMDSv2 | Founder | P1-PROMPT-11 |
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
