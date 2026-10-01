# Phase 1 (P1 Foundation): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P1, §7 M1, §8 A1, §11, §17 days 1 to 5, §22 orders 1 to 5. Updated 1 October 2026.

## Scope

P1 objective: a deployable, secure, observable empty system with all three clients building. Status key: IMPLEMENTED (code, tests, runs locally), PARTIAL, PLANNED (later phase), BLOCKED (needs an outside action), DEFERRED.

| Spec item | Status | Where / why |
|---|---|---|
| Monorepo, strict TypeScript, ESLint, Prettier, Vitest, gitleaks config, CI workflow | IMPLEMENTED (local) | Root config, `.github/workflows/ci.yml`. CI has not run on GitHub: the repository is not pushed (no GitHub organisation yet) |
| `.env*` and store credential files cannot be committed; planted secret blocked | IMPLEMENTED | `.gitignore` checked with `git check-ignore`; gitleaks found both planted secrets in a test file and nothing in the source |
| NestJS conventions: env, request id, log redaction, envelope, zod validation, rate limits, idempotency, RBAC guard + coverage test, audit writer, maintenance, health | IMPLEMENTED | `apps/api/src/common`, `apps/api/src/config`; 46 tests |
| Batch M1 migration and seeds | IMPLEMENTED | `packages/db/migrations/0001_foundation.sql` (9 tables from 07 v1.1 §6), `seeds/001_settings_and_notices.sql` (23 settings, 2 placeholder notices); 12 tests on PostgreSQL 16.14 |
| `GET /api/v1/health`, readiness, `GET /api/v1/app/status` | IMPLEMENTED | `apps/api/src/modules/platform` |
| `POST /events` | DEFERRED to P3 | D-P1-08 |
| OpenAPI | IMPLEMENTED (document), not served | Generated from the zod contracts to `packages/contracts/openapi/tatva-api.generated.json`; CI fails if it drifts. No public OpenAPI UI (spec lists it as cuttable; staff-only serving arrives with the staff realm) |
| CLI `staff:bootstrap` | IMPLEMENTED | `apps/api/src/cli/staff-bootstrap.ts`, 07 §8.7 |
| Worker with BullMQ | IMPLEMENTED | `apps/worker`: hourly J-09 purge (M1 parts). The notification outbox sweeper needs batch M2 (P3) |
| Web host with host routing (public, admin), admin shell, security headers, cross-host 404 test | IMPLEMENTED | `apps/web`; unit + Playwright |
| Expo app (expo-router), SecureStore API client, Sentry, theme from tokens, tabs placeholder, calls `GET /app/status` | IMPLEMENTED | `apps/mobile`; 12 Jest tests; development build on the iOS simulator: see Verification |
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
- App: see the final report of this session for the iOS simulator result.

## Visual QA findings fixed

1. Brand PNGs carried an alpha haze that showed as a grey box on ivory: cleaned (D-P1-17).
2. Router prefetches skipped the host rewrite and 404ed: proxy now runs for every page request.
3. Public header did not align with the centred content column at 1440 px: one shared column.
4. Unknown public paths rendered the bare root 404: catch-all renders the public-shell 404.
5. Focus was lost when closing the admin drawer after the background became inert: focus returns after the state update (caught by Playwright).
6. `upgrade-insecure-requests` would break plain-HTTP local assets: only when deployed.

## Known limitations

- No sessions yet: every non-public route answers 401 by design until P3.
- The admin console shell is visible without sign-in (D-P1-16); it must not be deployed to production before P3.
- App fonts load at runtime (D-P1-19); no app icon yet (Expo default) until the brand icon is produced in P2.
- Terraform, deploy pipelines, EAS cloud builds and device installs are blocked on accounts (see Scope).
- CI has never run on GitHub; it has been exercised only by running the same commands locally.

## Next phase dependencies

P3 needs: MSG91 account and DLT templates (production OTP), the counsel-approved notices (placeholders are seeded), the founder's choice of the first super admin email (for `staff:bootstrap`), and the contract additions `min_supported_version` / `latest_version` on `GET /app/status` and `POST /me/devices` (P11).
