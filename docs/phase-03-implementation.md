# Phase 3 (Identity and access): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P3, §8 A2 and A3, §17 days 6 and 7. Started 1 October 2026.

## Slice 1 (day 6, part of day 7): phone sign-in, bearer sessions, consent

| Item | Status | Where |
|---|---|---|
| Migration 0002: `otp_challenges`, `sessions`, `consents` | IMPLEMENTED | `packages/db/migrations/0002_auth_sessions_consent.sql` |
| `POST /auth/otp/request` (L-1, L-1a, L-2, L-3; lock check; supersede; fail closed) | IMPLEMENTED | `apps/api/src/modules/auth/otp.service.ts` |
| `POST /auth/otp/verify` (atomic attempts, constant-time compare, single use, L-5/L-6 lock, L-7) | IMPLEMENTED | same, plus `auth.service.ts` |
| Bearer sessions (opaque token, SHA-256 stored, Valkey cache, absolute and idle expiry) | IMPLEMENTED | `session.service.ts` |
| `POST /auth/logout`, `POST /auth/logout-all` | IMPLEMENTED | `auth.controller.ts` |
| Account-state gate and active-role check in the access guard | IMPLEMENTED | `common/access/access.guard.ts` |
| `GET /me`, `GET /legal/notices/current`, `POST /me/consents` (`given`, `declined` with hard delete) | IMPLEMENTED | `apps/api/src/modules/me` |
| MSG91 sender | WRITTEN, NOT EXERCISED | D-P3-02 |
| App: A-03 phone, A-04 code (SMS autofill, resend, edit number), A-18 consent, Account tab, sign out, session restore from the keychain | IMPLEMENTED | `apps/mobile/src/app/{sign-in,onboarding,(tabs)}` |
| OTP abuse suite, sessions, consent, gate tests | IMPLEMENTED | `apps/api/test/auth.e2e.test.ts` (20 tests) |

Verified end to end on the local API: code request → verify → new `pending_consent` account with a bearer token and `next: consent`.

## Slice 2 (day 7): name, roles, role switch, role tabs

| Item | Status | Where |
|---|---|---|
| `PATCH /me` (name in any script, letters and spaces; L-10) | IMPLEMENTED | `apps/api/src/modules/me/account.service.ts` |
| `PATCH /me/roles` (name required first; first role becomes active; session rotated, new token in the body) | IMPLEMENTED | same; `SessionService.rotate` |
| `PATCH /me/active-role` (held roles only; audited) | IMPLEMENTED | same |
| App: A-05 name, A-06 role (choice cards), role tab bars, A-07 role switch sheet and "also join as" on Account | IMPLEMENTED | `apps/mobile/src/app/onboarding`, `(tabs)` |
| Home, Messages, Portfolio tabs | PLACEHOLDER STATES (honest empty states naming what comes next) | built in P7, P8, P9, P6 |
| Tests | 5 new API tests (72 total) | `apps/api/test/auth.e2e.test.ts` |

## Remaining in P3

1. Staff realm: Argon2id, TOTP with replay protection, lockout, staff cookie, ADM-01, ADM-23, CLI invite / 2FA reset / disable.
2. Deletion with step-up OTP and 14-day grace (A-20), deletion executor; consent withdrawal; A-09 account.
3. A-17 suspended, A-23 maintenance (done in P1), A-16 force update (`min_supported_version` on `GET /app/status`).
4. Notification core (outbox, in-app rows) and the rest of batch M2 (`data_requests`, `notifications`, `notification_deliveries`, `notification_preferences`).
