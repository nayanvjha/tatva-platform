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

## Remaining in P3

Nothing to build. Open items: device runs of the P3 screens on a physical Android phone and an iPhone (P3 definition of done says "on both platforms"; needs the founder's phone and Apple enrolment), MSG91 DLT templates for real SMS (D-P3-02, D-P3-18), and the REVIEW rows D-P3-08, 13, 26, 28.

## Design alignment, account and system (16 Oct 2026)

Wave 2 of `TATVA-DOCS/17-BUILD-ROADMAP/phases/DESIGN-ALIGNMENT-P3-P5.md` for A-07, A-09, A-15, A-16, A-17, A-20 and A-23. Main sheets: `tatva-account.html` (A-07, A-09, A-20) and `tatva-global-states.html` (A-15, A-16, A-17, A-23). Decisions D-DA-A-01 to D-DA-A-14.

| Screen | Now matches the sheet | Not built, and why |
|---|---|---|
| A-07 Role switch sheet (`components/RoleSwitchSheet.tsx`) | Title "Viewing as", radio rows ("Current", the business name, the verification pill, never a negative badge), select then "Switch to Professional" or "Switch to Homeowner" ("Switching"), failure Toast above the sheet, "Connect to switch.", 403 role not held (row removed, banner), "Discard your changes and switch?" for any screen that registers unsaved input (`lib/unsaved.ts`), "Now viewing as ..." toasts, the professional-side caption, single role "Join as a professional" (adds the role, opens P-01) and "Add homeowner role" (goes to Home), centred panel from 768 | Business name on the homeowner side (D-DA-A-04). "Role added" notification (P11) |
| A-09 Account and settings (`(tabs)/account.tsx`, `account/details.tsx`) | Bar "Account" with the bell, identity block without a card (avatar 56, name, role Tag, "Mobile number ending 42"; professional caption "Viewing as Professional"), eyebrow groups with hairline rows, switch row first for dual roles, You (Your details, locality value or "Add your locality"), Role (single role), Privacy, Help (external rows named "..., opens the Tatva website", "Changed your number?" sheet), Account (Sign out of all devices sheet with signing out and failure, Delete account), secondary "Log out" with its dialog and "Logging out", version caption; loading skeleton, details failed region, offline "Last updated" with the drawn disabled rows; professional rows Your details, Edit profile or "Finish your profile", Verification pill, "Preview my profile", link captions, Roles group for a single role. "Finish setting up" removed. Your details section: Save name, Saving, Saved, invalid, failed, offline | Orders, Addresses, My AI designs and drafts (Shop, AI), Notifications and Notification preferences (P11), Blocked people (P10), "Copy public link" and "Link copied" (P7 verification and D-DA-A-08), the deletion-scheduled spare banner (not used at launch) |
| A-15 Offline (`components/States.tsx` OfflineBanner, `lib/connection.ts`, `components/AppStatusGate.tsx`) | Strip under the app bar as a layer: "You are offline", "Reconnecting", "Back online" once; full screen at launch with "Trying again", the still-offline line after a failed retry, the not-responding variant when the device is online, automatic reconnect; a lost connection mid-session never replaces the screen. Write-blocking pattern `useOfflineGate()` with `OFFLINE_REASON` ("You are offline") | Applying it on the other groups' screens (M-01, M-02, P-12, P-14, H-10, H-32 hosts) |
| A-16 Force update | External-link icon, accessible name "Update Tatva, opens the store", no-store-link sentence, the column scrolls at 200 percent with the button pinned (StatusScreen) | None |
| A-17 Suspended (`app/suspended.tsx`) | Root bar with the wordmark only, "Suspended" danger pill, "Your account is on hold", the reason with "This started on Sat 3 Oct 2026" (`suspension.since`), "a review by our team" when the category is missing, "While it is on hold" list, "What you can still do", "Think this is a mistake?" with the placeholder or "Contact support", loading skeleton, details failed with tertiary Try again, offline "You are offline", deletion also scheduled banner, Log out dialog, reinstated toast. A write answered 403 ACCOUNT_SUSPENDED opens A-17 (`components/SystemNotices.tsx`) | "Read my messages" and the read-only inbox (M-01, P9) |
| A-20 Delete account (`account/delete.tsx`) | Self-restore removed (MVP-D-119): the pending view shows the scheduled state and support only; the app no longer calls `DELETE /me/deletion-request` (the route stays for support). "Step 1 of 2", "What happens when you delete your account", icon consequence lists (homeowner, dual role, professional with zero counts omitted), counsel placeholders, "I understand", "Keep my account" above "Continue to delete" ("Sending code"), withdraw-consent banner (`?from=withdraw`), 429 banner with the server time, offline "Connect to continue."; "Step 2 of 2", "Enter the code to confirm", only the final button in danger, "Delete your account?" dialog, "Deleting" and "Confirming", wrong, expired, locked and request-failed copy, 409 to the scheduled view; scheduled view with icon, large date, support placeholder, "Copy the date", "Done" | Open order block (Shop) |
| A-23 Maintenance | " IST" on the time, "Checking", "Still updating" caption, re-check every 60 s in the foreground, unplanned copy when `message_key` is set, drawn over the mounted app so the screen and drafts survive, "Tatva is back." toast, mid-session 503 MAINTENANCE opens A-23 | Staff banner on ADM-01 (admin group) |

Shared-file edits, kept small for the merge: `app/_layout.tsx` mounts `SystemNotices` (2 lines); `components/States.tsx` OfflineBanner, `useOffline` and ForceUpdateScreen only; `lib/errors.ts` the DELETION_PENDING line no longer offers a restore; `lib/routing.ts` unchanged. Kit additions, all optional props: Button `trailingIcon` and `accessibilityLabel`, Radio `description` and `trailing`, ListRow `accessibilityLabel`, Dialog `cancelLabel`, BottomSheet `notice` and `tabletPanel`, a presentational `Toast`; StatusScreen scrolls; theme `size.tabletMin`. Also `(tabs)/_layout.tsx` (a suspended account with a pending deletion stays on A-17), `account/privacy.tsx` (withdraw goes to `/account/delete?from=withdraw`) and `lib/account-screens.test.tsx` (A-17 tests moved to `lib/suspended.test.tsx`).

API: `Me.suspension` is also reported while a deletion is pending for a suspended account, and `next` is then `suspended` (contracts 0.12.1, no shape change, two e2e tests in `deletion.e2e.test.ts`). The A-17 start date already existed as `suspension.since`.

Tests: mobile 200 (was 130): A-09, A-07 and Your details 30, A-20 20, A-17 9, system states 14 (A-15, A-16, A-23, dates, the 403 route), API client 1. API e2e 2 added.
