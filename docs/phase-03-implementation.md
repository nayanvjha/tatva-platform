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

## Slice 3 (day 8): staff realm

| Item | Status | Where |
|---|---|---|
| Argon2id passwords (policy: 12+ characters, not the email, not common); same answer and timing for unknown email and wrong password | IMPLEMENTED | `apps/api/src/modules/staff/staff-auth.service.ts`, `password-policy.ts` |
| TOTP with one step of tolerance and replay refusal; seeds sealed with AES-256-GCM | IMPLEMENTED | `apps/api/src/common/totp.ts`, `secret-box.ts` (D-P3-11, D-P3-12) |
| Lockout: 5 failed passwords or codes lock for 15 min; a challenge allows 5 codes | IMPLEMENTED | same |
| Staff cookie `__Host-tatva_admin` (HttpOnly, Secure, SameSite=Strict), 8 h absolute, 30 min idle, checked in the database each request | IMPLEMENTED | `staff-session.service.ts` (D-P3-10) |
| Admin realm in the access guard: CSRF origin check on writes (`ADMIN_ORIGINS`), active staff, role check (super admin holds every role); member bearer tokens ignored | IMPLEMENTED | `apps/api/src/common/access/access.guard.ts` |
| CLI: `staff:cli invite`, `reset-2fa`, `disable` (last super admin cannot be disabled); all audited | IMPLEMENTED | `apps/api/src/cli/staff.ts` |
| Web: ADM-01 sign-in, two-factor step, ADM-23 first-time setup (password, then QR enrolment from the setup link fragment); console gated; nav filtered by role; sign out | IMPLEMENTED | `apps/web/src/app/console/(auth)`, `(app)/layout.tsx` |
| Recovery codes | NOT BUILT (D-P3-13, REVIEW) | |
| AL-6 alert on repeated failures | DEFERRED (D-P3-14) | audit rows written |
| Break-glass access grants | DEFERRED (MVP-D-119, D-P3-16) | |
| Tests | 4 unit (TOTP vectors, secret box) + 12 API end-to-end (89 API total); web Playwright 25 passing (sign-in gate, setup page, console with a stub `/admin/me`) | `apps/api/test/staff.e2e.test.ts`, `apps/web/e2e` |

Verified in the browser against the local API: setup link → password → QR enrolment → console as super admin; sign out → `/login`; email and password → two-factor code → console.

## Slice 4 (day 9): account deletion (A-20)

| Item | Status | Where |
|---|---|---|
| Step-up code (`purpose = step_up`, `deletion_request`): session required, no phone in the body, sent to the account's number, own cooldown, shared phone limits and locks; isolated from sign-in in both directions | IMPLEMENTED | `apps/api/src/modules/auth/otp.service.ts` (D-P3-18) |
| Migration 0003 `data_requests` (07 §3.3.3) with the open-request unique index and all CHECKs | IMPLEMENTED | `packages/db/migrations/0003_data_requests.sql` (D-P3-19) |
| `GET /me/deletion-preview` | IMPLEMENTED (conversation, consultation and portfolio counts are 0 because those tables do not exist yet) | `apps/api/src/modules/deletion` |
| `POST /me/deletion-request`: step-up code, idempotency key, L-11 (3 a day), 14-day grace from `deletion.grace_days`, every session revoked, audited | IMPLEMENTED | same (D-P3-23) |
| `DELETE /me/deletion-request`: restore to active (or suspended if it was), session rotated, audited; repeat answers 404 | IMPLEMENTED | same (D-P3-20) |
| `GET /me` `deletion` block; `DELETION_PENDING` errors carry `execute_after`; sign-in during grace routes to `restore` | IMPLEMENTED | `me.service.ts`, `access.guard.ts` |
| J-10 deletion job every 15 minutes: erases P3 data and writes the tombstone; the number can register again | PARTIAL (P3 tables only; later phases add their steps) | `apps/worker/src/jobs/deletion.ts` (D-P3-22) |
| Cancel consultations at request (REQ-DEL-006), NTF-37/38/39, exception check, PostHog deletion, erasure ledger | DEFERRED / BLOCKED | D-P3-22 |
| J-09 purge of `otp_challenges` after 24 hours | IMPLEMENTED | `apps/worker/src/jobs/purge.ts` (D-P3-25) |
| App: A-20 consequences, step-up code, scheduled confirmation (device signed out), restore state; Account rows "Delete account" and, during grace, "Restore my account" | IMPLEMENTED | `apps/mobile/src/app/account/delete.tsx`, `(tabs)/account.tsx` (D-P3-24) |
| Tests | 8 API end-to-end (`apps/api/test/deletion.e2e.test.ts`), 1 database constraint test, 3 worker tests (J-10 erasure, resume, J-09 codes), 2 app screen tests | |

Verified against the local API with curl: sign in, consent, preview, step-up code, deletion (201; the old token answers 401), sign in again during grace (`next: restore`, `deletion` filled), restore (status `active`).

## Slice 5 (day 10): consent withdrawal, account on hold, force update

| Item | Status | Where |
|---|---|---|
| `POST /me/consents` `withdrawn`: purposes still held only, rows appended, audited, idempotent; essential purposes answer `next = delete_account` | IMPLEMENTED (essential list is a placeholder setting, D-P3-26) | `apps/api/src/modules/me/consent.service.ts` |
| `GET /me/consents`: history newest first with cursor, plus purposes held per notice | IMPLEMENTED | same (D-P3-30) |
| Effect of withdrawing optional purposes on processing (analytics forwarding, notifications) | PLANNED | each consumer checks held purposes when it is built (P11, P14) |
| `GET /app/status` version gates from `settings.app.versions` | IMPLEMENTED (no gate seeded) | `apps/api/src/modules/platform` (D-P3-29) |
| App A-16: blocking update screen below the minimum version | IMPLEMENTED (iOS store link BLOCKED) | `apps/mobile/src/components/AppStatusGate.tsx`, `src/lib/version.ts` |
| App A-17 `/suspended`: reason in plain words, what still works, delete, sign out; reinstated accounts go home | IMPLEMENTED (appeal button needs a support address, D-P3-27) | `apps/mobile/src/app/suspended.tsx` |
| App A-18 view mode `/account/privacy`: purposes held, withdrawal with confirmation, essential withdrawal continues to A-20 | IMPLEMENTED | `apps/mobile/src/app/account/privacy.tsx` |
| Restricted accounts never see the tabs | IMPLEMENTED | `(tabs)/_layout.tsx` (D-P3-31) |
| Tests | 5 API end-to-end (`consent.e2e.test.ts`), app status contract and e2e, 3 version unit tests, 3 app screen tests | |

## Slice 6 (day 11): notification core and client events

| Item | Status | Where |
|---|---|---|
| Migration 0004: `notifications`, `notification_deliveries` (without the web-push column), `notification_preferences` | IMPLEMENTED | `packages/db/migrations/0004_notifications.sql` (D-P3-32) |
| `NotificationService.emit` in the business transaction, dedupe key per event; NTF-37 on deletion request, NTF-38 on restore | IMPLEMENTED (in-app only) | `apps/api/src/modules/notifications` (D-P3-33) |
| `GET /notifications` (cursor, unread count, `stale`), `POST /notifications/read` (own rows only) | IMPLEMENTED | same (D-P3-36) |
| Delivery channels, outbox sweeper, preferences endpoints, notification centre A-13, push | PLANNED (P11) | D-P3-33 |
| `POST /events`: client catalogue with strict props, per-event results, duplicates refused, time clamped, guest rows held, event-count limit | IMPLEMENTED | `apps/api/src/modules/events`, `packages/contracts/src/events.ts` (D-P3-34, D-P3-35) |
| App sending analytics events | PLANNED (P15) | |
| J-10 erases the person's notifications and preferences and clears them as actor on others' rows | IMPLEMENTED | `apps/worker/src/jobs/deletion.ts` |
| Tests | 6 API end-to-end (`notifications-events.e2e.test.ts`), 1 database constraint test, J-10 test extended | |

## Design alignment, admin console (16 Oct 2026)

ADM-01, ADM-23 and the console shell rebuilt to `DESIGN/02-DESIGN-SHEETS/src/tatva-admin-shell.html` (31.1, 31.4 to 31.6, 38.3), with the staff maintenance banner from `tatva-global-states.html` (rules in `TATVA-DOCS/17-BUILD-ROADMAP/phases/DESIGN-ALIGNMENT-P3-P5.md`). Copy is the sheet's, including PROPOSED strings.

| Item | Status | Where |
|---|---|---|
| Shell: rail brand block, groups, 44 items with the 2 px bronze edge, footer with name, role and "Sign out" ("Signing out" while it runs); Image review queue badge, warning tone once anything is past 24 hours, named "Image review, 5 waiting, 2 past 24 hours"; offline then maintenance banners under the top bar; ADM-01 at the 8-hour limit | IMPLEMENTED | `apps/web/src/components/admin/AdminShell.tsx`, `(app)/layout.tsx` |
| Verifications and Reports badges | PLANNED (P7, P14) | the queues do not exist yet |
| ADM-01: door on ivory (panel max 480, offset 80, 24 below 1024, no shadow), wordmark 112 with "Operations", "Tatva operations", `name@tatva.example`, show or hide password, "Sign in" / "Signing in", the two helper lines | IMPLEMENTED | `(auth)/layout.tsx`, `(auth)/login/SignInForm.tsx` |
| ADM-01 states: empty fields on submit (field errors, focus on the first), wrong email or password (one notice, password cleared, email kept), locked with a ticking countdown and the button disabled, network limit, server fault, request failed, offline, session ended (idle, 8 hours, signed out elsewhere) with return to the requested route, staff during app maintenance | IMPLEMENTED | `SignInForm.tsx`, `notices.tsx`, `lib/admin-paths.ts` (D-DA-W-04, D-DA-W-07) |
| ADM-01 "Network not allowed" | NOT BUILT | PROPOSED in the sheet; no allowlist exists |
| ADM-23 verify (`/login/2fa`): six cells with auto-submit, "Verify" / "Verifying", wrong code line, challenge expired (locked cells, "Back to sign-in"), locked countdown, too many attempts, request failed keeps the code, offline, "Lost access to your authenticator?" panel, "Use a different account" | IMPLEMENTED | `(auth)/login/2fa/TwoFactorView.tsx`, `(auth)/code.tsx` |
| ADM-23 enrol at `/setup-2fa`: "Set up two-step verification", two numbered steps, QR square with the key in groups of four as its text alternative, copy with "Copied", QR loading and failed with "Try again", "Turn on" / "Turning on", toast "Two-step verification is on." on the console. No authenticator product named, no recovery codes | IMPLEMENTED | `(auth)/setup-2fa/EnrolView.tsx` |
| Invite password step kept before the two designed steps (alignment default), styled to the panel; `/setup` with a challenge and no token goes to `/setup-2fa` | IMPLEMENTED | `(auth)/setup/SetupView.tsx` |
| "Two-step verification" on every screen; "two-factor", "2FA" and "TOTP" removed from the console | IMPLEMENTED | |
| API: 401 `SESSION_EXPIRED` carries `details.reason` (`idle`, `absolute`, `revoked`) | IMPLEMENTED | `staff-session.service.ts` `resolveWithReason`, `access.guard.ts` |
| Idle warning banner; reason restored after expiry | NOT BUILT | both PROPOSED in the sheet (31.6 frames 2 and 3), wait for the owner |
| Tests | 21 screen tests (`apps/web/src/app/console/auth-screens.test.tsx`), 13 rule tests (`src/lib/console-rules.test.ts`), 8 Playwright flows x 2 viewports (`e2e/auth.spec.ts`), 1 API end-to-end (session end reasons, `staff.e2e.test.ts`) | |
| Visual check | IMPLEMENTED | built app against the stub API at 1280 and 390; screenshots compared with the sheet frames |

## Remaining in P3

Nothing to build. Open items: device runs of the P3 screens on a physical Android phone and an iPhone (P3 definition of done says "on both platforms"; needs the founder's phone and Apple enrolment), MSG91 DLT templates for real SMS (D-P3-02, D-P3-18), and the REVIEW rows D-P3-08, 13, 26, 28.
