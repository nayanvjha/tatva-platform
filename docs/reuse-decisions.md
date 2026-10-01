# Rapidry reuse decisions

Rapidry: `/Volumes/Crucial/LaundryApp-Project` (Express/JavaScript backend, Expo `customer-app` and `agent-app`). Patterns are ported and re-written for NestJS and the Tatva contract; no file is copied as is.

| Pattern | Rapidry source | Verdict | What Tatva did in P1 |
|---|---|---|---|
| Environment validation | `backend/src/config/env-validation.js` | REUSE WITH MODIFICATION | zod schema in `apps/api/src/config/env.ts`, validated before anything connects; problems list names only; TLS to RDS, Sentry and proxy hops required in deployed environments. Rapidry's warn-only secret length and fallback encryption key are **not** carried |
| Request id | `backend/src/middleware/request-id.middleware.js` | REUSE WITH MODIFICATION | `apps/api/src/common/http/request-id.ts` + AsyncLocalStorage; accepts any valid UUID, echoes it, used in logs, errors and audit |
| Log redaction | `backend/src/utils/logger.js` (value regexes) | REBUILD FOR TATVA | Allow-list serializers in pino (`common/logging/logger.ts`): route template, method, status only; database errors lose `query`, `parameters`, `detail` |
| Error envelope | `backend/src/middleware/errorHandler.js` | REBUILD FOR TATVA | 08 §1.8 envelope `{ error: { code, message, details, request_id } }`, one catalogue in `packages/contracts`, 404 and 405 handled, 5xx to Sentry with the request id |
| Rate limiting | `backend/src/middleware/rateLimiter.js` | REUSE WITH MODIFICATION | Token bucket Lua script in Valkey keyed by bucket id and subject (never by raw path), defaults from `settings.limits.rate`, fail open with an error log; OTP buckets fail closed in P3 |
| Idempotency (server) | `backend/src/middleware/idempotency.middleware.js` | REBUILD FOR TATVA | Key inserted in the same transaction as the resource (MVP-D-071), replay re-reads the resource, no response bodies stored, concurrent duplicate waits on the index |
| Idempotency (client) | `agent-app/src/services/idempotency.ts`, `lib/requestId.ts` | REUSE DIRECTLY (logic) | `packages/core`: `IdempotencyKeys` and `uuidV4` without the `Math.random` fallback; keys are never minted inside an interceptor retry |
| Permission catalogue and coverage test | `permission.middleware.js`, `admin.routes.permissions.test.js` | REUSE WITH MODIFICATION | `@Access` policy on every route, fail-closed guard, and `test/route-coverage.test.ts` that walks every route (no hand-kept list). Staff permission catalogue arrives with the staff realm in P3 |
| Maintenance switch | `backend/src/middleware/adminMaintenance.js`, `operationsControl.js` | DO NOT USE (behaviour) | Honest 503 `MAINTENANCE` with `Retry-After` and `details.ends_at`, driven by `settings.maintenance`, admin realm unaffected. No fake outages or fake 401/404 |
| CI | `.github/workflows/ci.yml` | REUSE WITH MODIFICATION | One workflow: gitleaks, format, build, lint, typecheck, tests with Postgres 16 and Valkey services, OpenAPI drift, web Playwright. Mobile Jest runs in CI (Rapidry never ran its app tests) |
| API client (app) | `customer-app/src/services/api.ts` | REUSE WITH MODIFICATION | `apps/mobile/src/lib/api/client.ts` on `fetch`: cryptographic request id kept across the single GET retry, no write retries, envelope codes, contract validation, SecureStore bearer. Mock adapter and base-URL discovery dropped |
| Secure storage | `customer-app/src/services/secureStorage.ts` | REUSE WITH MODIFICATION | `apps/mobile/src/lib/session/store.ts`: one token, `WHEN_UNLOCKED_THIS_DEVICE_ONLY` |
| app.config and eas.json | `customer-app/app.config.js`, `eas.json` | REUSE WITH MODIFICATION | Profiles development, development-simulator, preview, production with channels and EAS environments; every value from environment variables. Firebase values, `google-services.json` and ASC key paths **not** carried |
| Force update, semver | `customer-app/src/hooks/useForceUpdate.ts`, `utils/semver.ts` | REUSE WITH MODIFICATION | P3 (A-16), reading `min_supported_version` from `GET /app/status` |
| Offline banner | `customer-app/src/components/shared/OfflineBanner.tsx` | REUSE WITH MODIFICATION | P2 (A-15), using `isInternetReachable` and tokens (Rapidry's hardcoded colour is not carried) |
| Token constants and `lint-tokens.js` | `customer-app/src/constants/*`, `scripts/lint-tokens.js` | Structure only; DO NOT USE values | P1 uses a generated theme; the token lint script is P2 with the kit |
| Jest setup, Maestro | `customer-app/jest.setup.ts`, `.maestro/01_smoke.yaml` | REUSE WITH MODIFICATION | `apps/mobile/jest.setup.ts` (SecureStore mock), `.maestro/smoke.yaml` against the real app, no hidden E2E screen |
| OTP client and screen | `customer-app/src/utils/phoneAuth.ts`, `OTPVerificationScreen.tsx` | REUSE WITH MODIFICATION in P3 | `DEV_OTP_CODE = '123456'` is never carried |
| JWT or localStorage sessions, admin login without 2FA, base64 uploads, cross-region deploy | various | DO NOT USE | Not used |
