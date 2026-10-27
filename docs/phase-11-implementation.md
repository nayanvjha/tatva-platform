# Phase 11 (P11 Notifications: push and in-app): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P11-PLAN.md` (26 Oct 2026, phase 6.0; it wins over `02-MASTER-ROADMAP.md` "## P11 Notifications (push and in-app)" where they disagree) and the frame list `phases/.p11-design-frames.txt` (115 entries, 76 in scope). Build prompts: `phases/PART-6/`, phases 6.0 to 6.8. Specification: 11 notifications, SRS §22 and §7.9, 07 §3.13, 08 (827, 845, 865, 2079, 2097), MVP-D-115 (Expo push with a `devices` table, replacing the Web Push text of the MVP definition set). Decisions `D-P11-01` onward in `decision-log.md`.

## Scope

People hear from Tatva when the app is closed, and every notice has a home inside it:

- **Android and iPhone from the first build** (founder direction, 26 Oct 2026): push through FCM on Android and APNs on iPhone, both carried by the Expo push service; Android channels and the Android 13 permission; both apps built in 6.8.
- **Every installed version stays reachable** (the Rapidry lesson): each install registers on every launch with its app version, with or without a token; app version 0.2.0 separates the runtime from older binaries; push payloads are versioned; a locked "Update Tatva" notice (NTF-70) can reach devices below a version; the A-16 gate is the floor.
- **Centre and preferences:** A-13 notification centre, A-19 preferences (only messages can be turned off), A-08 pre-prompt, the bell count.
- **Not here:** email, SMS fallback, quiet hours (cut), staff push, Amendment A notices, creating credentials (founder).
- **How it is checked:** the app never runs on the laptop (founder rule). jest and typecheck prove the code on both platforms; the founder walks both phones (6.8).

| Part 6 phase | What | Status |
|---|---|---|
| 6.0 | Plan, frames, credential check (no code) | IMPLEMENTED (`P11-PLAN.md`, `.p11-design-frames.txt`) |
| 6.1 | Data, contracts and pure rules (T01 to T06) | IMPLEMENTED (this record) |
| 6.2 | Devices, preferences, badges API (T07 to T12) | IMPLEMENTED |
| 6.3 | Outbox and push worker (T13 to T17) | IMPLEMENTED |
| 6.4 | Every notice wired (T18 to T22) | IMPLEMENTED |
| 6.5 | Kit (T23 to T28) | IMPLEMENTED |
| 6.6 | Push on Android and iPhone (T29 to T34) | IMPLEMENTED |
| 6.7 | A-13, A-19, bell (T35 to T38) | IMPLEMENTED |
| 6.8 | Verify, deploy, both builds, records (T39 to T46) | IMPLEMENTED; app builds wait for founder steps |

## Credentials (6.0, read through the Expo API; values never read)

| Platform | App id | Credential | State | Founder step |
|---|---|---|---|---|
| iPhone | `in.tatva.app.staging` | APNs push key | Missing | `npx eas-cli credentials` → iOS → testflight → Push Notifications → add a new key |
| Android | `in.tatva.app.staging` | Credentials record | None yet | Created by the first Android staging build |
| Android | `in.tatva.app.staging` | FCM V1 service account key | Missing | Firebase project; `eas credentials` → Android → preview → Google Service Account → FCM V1 |
| Android | preview environment | `GOOGLE_SERVICES_JSON` file variable | Missing | Firebase `google-services.json` via `eas env:create --type file --visibility secret` |

## Phase 6.1 (26 October 2026): data, contracts and pure rules

The founder asked for an uninterrupted run, so the Part 4 and Part 5 walks were not awaited (risk R-1).

| Task | What was built | Status |
|---|---|---|
| T01 Migration 0012 | `packages/db/migrations/0012_devices.sql`: enum `push_permission`; `devices` (user, session SET NULL, installation id, android or ios only, Expo token unique when present, permission, app version checked, build, OS, locale, seen); `notification_deliveries.device_id` (push rows have one, others none, `deliveries_device_ck`), unique per notice and device, `provider_ticket` with a receipts index; grants per role | IMPLEMENTED |
| T02 Drizzle and migrator tests | `schema.ts` (`devices`, `pushPermission`, delivery columns, `M9_DEVICE_TABLES`); "0012 devices (P11)": installation and token uniqueness, platform, token, version and installation checks, a device before permission, delivery device rules, session SET NULL, cascade from device to deliveries, grants | IMPLEMENTED |
| T03 Contracts 0.24.0 | `notifications.ts`: `DevicePlatform`, `PushPermission`, `ExpoPushToken`, `RegisterDevice`, `Device` (never the token), `PreferenceGroup`, `NotificationPreferences`, `PreferencesQuery`, `UpdatePreferences`, `Badges`, `PushData` v1 and `readPushData` (any version, relative links only); server events `notification_pref_changed` and `notification_sent` (never forwarded); OpenAPI `openapi/notifications.ts` registers the notification, device, preference and badge routes | IMPLEMENTED |
| T04 Push catalogue | `packages/core/src/push.ts`: `PUSH_CODES` (code, group, Android channel), `pushCopy` for every pushed code (fixed sentences, display labels, the decline label, the project title for NTF-15, NTF-70 PROPOSED), `fit`, `pushCopyProblems` (length, dash, "@", link, long number) | IMPLEMENTED |
| T05 Rules | `pushDecision` (not pushable, inactive, blocked, preference, consent, no device, recently read; locked groups ignore preference and consent), `OFFABLE_GROUPS`, `badgeText` ("9+", "99+"), `compareAppVersions` | IMPLEMENTED |
| T06 Records | This record; `decision-log.md` D-P11-01 to D-P11-28 | IMPLEMENTED |

### Index check (EXPLAIN, 20,000 users with one device each)

| Query | Plan |
|---|---|
| A user's eligible devices | `devices_installation_uq` (user prefix) |
| Token takeover | `devices_token_uq` |
| Devices below a version on a platform | `devices_version_idx` |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| migrator "0012 devices (P11)" | 3 | Uniqueness, checks, delivery device rules, cascades, grants |
| contracts `notifications.test.ts` | 3 | Registration on both platforms with and without a token; payload v1 read from any version with only relative links; preference shape and event props without text |
| core `push.test.ts` | 17 | The sheet's strings; every sample input within the rules; fitting; groups and channels; the decision table; caps and versions |

### For phase 6.2

- Build `POST /me/devices`, `DELETE /me/devices/{id}`, preferences and badges in the notifications module; the shapes are in `@tatva/contracts` `notifications.ts`.
- Delete devices in `SessionService.revoke` and `revokeAll` (sessions are revoked, not deleted, so the FK does not fire) and in J-10.
- `PUSH_CODES` and `OFFABLE_GROUPS` in `@tatva/core` decide which groups the preference screen lists and which are locked.

## Phase 6.2 (26 October 2026): devices, preferences, badges and the notifications API

| Task | What was built | Where |
|---|---|---|
| T07 | `POST /me/devices` (upsert by user and installation; 201 new, 200 refresh; a token moving to another installation or member is cleared on its old row; the platform header must agree with the body; never returns the token) and `DELETE /me/devices/{id}` (own rows only, 404 otherwise) | `modules/notifications/devices.service.ts`, `me-notifications.controller.ts` |
| T08 | Logout deletes the session's devices; logout-all and the deletion request (both `revokeAll`) delete all of the member's devices; a role change moves devices to the rotated session; J-10 deletes devices before sessions | `auth/session.service.ts`, `apps/worker/src/jobs/deletion.ts` |
| T09 | `GET /me/notification-preferences` (homeowner: messages, security, account, safety; professional adds verification; a missing row is enabled; `push_available`; the asking installation's state through `?installation_id=`) and `PUT` (active only; locked group 422 `LOCKED_PREFERENCE` with `{group}`, the whole request refused; a group outside the five 400; `notification_pref_changed` once per real change) | `preferences.service.ts` |
| T10 | `GET /me/badges` `{notifications, messages, conversations_with_unread}`; messages for the active role, hidden and own messages never counted, as in `GET /conversations` | `preferences.service.ts` |
| T11 | Stale checks for conversation (gone or not a participant), portfolio project (gone, deleted or not the reader's), verification case, professional (tombstoned) and data request | `notification.service.ts` |
| T12 | Emit refuses any group outside security, account, messages, verification and safety (P11.3-5); route coverage lists the five new routes | `notification.service.ts`, `test/route-coverage.test.ts` |

Access: devices and badges for active, suspended and deletion pending (so a suspended member can still be told about their account); preferences read for active and suspended, write for active. Staff sessions get 401 on all of them. Default bucket L-29.

Tests: `test/devices.e2e.test.ts` (7), `test/notifications-api.e2e.test.ts` (7), J-10 now checks `devices` in `apps/worker/test/deletion.test.ts`.

### For phase 6.3

- `DevicesService` is exported from `NotificationsModule`; the worker reads `devices` with its own role (select, update, delete).
- `MEMBER_GROUPS` in `notification.service.ts` is the emit allow-list; delivery rows go in `emit` after the in-app insert.
- `notification_preferences` rows exist only for `messages` with channel `push`; a missing row means on.

## Phase 6.3 (26 October 2026): the outbox and the push worker

| Task | What was built | Where |
|---|---|---|
| T13 | `emit` writes one queued push row per ready device (token, permission granted or provisional) after the shared push rule, with the copy fixed at write time, then `NOTIFY tatva_push` (D-P11-30, D-P11-32). Codes with blanks (NTF-15 to 18) need `push` input, else in-app only until 6.4 wires them | `notification.service.ts`, `packages/db/src/push.ts` |
| T14 | `PushProvider`: Expo (batches of 100, receipts of 1,000, optional `EXPO_ACCESS_TOKEN`), fake (local and test only, refused elsewhere by `env.ts`), disabled (default) | `apps/worker/src/push/provider.ts`, `env.ts` |
| T15 | Payload: same title, body, data `{v: 1, n, code, link}` and sound on both platforms; Android `channelId`, iPhone `interruptionLevel: active`; priority high for messages and verification decisions; expiry by priority (D-P11-31). Send-time re-check of state, block, preference, consent, device and "already read" (D-P11-29) | `push/payload.ts`, `jobs/push.ts` |
| T16 | R2 retries (4 attempts, 30 s) for rate limits and outages; the last one throws `UnrecoverableError` into the failed set (kept 14 days, "push dead letter" logged with the count); DeviceNotRegistered clears the token and keeps the device row; receipts every 15 minutes; sweeper every minute (2 minutes late); `notification_sent` per outcome (never forwarded) | `jobs/push.ts`, `main.ts`, `queues.ts` |
| T17 | `notify-update:cli` (staff email, platform, below a version; dry run by default; `--send` writes NTF-70 through `emit`; one audit row per run) | `apps/api/src/cli/notify-update.ts` |

Logs from the push job carry code, delivery id, platform, outcome, attempt and reason only.

Tests: `apps/worker/test/push.test.ts` (11), `apps/api/test/outbox.e2e.test.ts` (5).

### Running the update notice and the A-16 floor on staging (for 6.8)

- Dry run: `railway ssh --service api -- node dist/cli/notify-update.js --by <staff email> --platform all --below 0.2.0`; add `--send` to notify.
- A-16 reads the `app.versions` settings row (`min_supported` and `latest` per platform). Builds from before 0.2.0 never registered a device, so the settings row is their only floor.

### For phase 6.4

- Pass `push: {code: 'NTF-16', homeownerFirstName, category, locality}`, `{code: 'NTF-17', senderLabel, unread}`, `{code: 'NTF-18', professionalLabel, reason}` and `{code: 'NTF-15', projectTitle}` from the emitters.
- Merge NTF-17: before writing a new NTF-17 push for a conversation, end older queued NTF-17 rows for it `suppressed` with reason `collapsed`.

## Phase 6.4 (26 October 2026): every notice wired

| Task | What was built | Where |
|---|---|---|
| T18 | NTF-16 passes the homeowner's first name and the enquiry's category and area; NTF-17 the sender (homeowner by first name, professional by display name) and the unread count; NTF-18 the professional's display name and reason; NTF-15 the project title. Fixed-copy codes (10, 11, 12, 13, 33, 49, 50, 51, 70) need nothing. Worker notices stay in-app or staff (D-P11-36) | `conversations.service.ts`, `reports.service.ts` |
| T19 | One message push per conversation: a new NTF-17 row suppresses older queued ones (`collapsed`); the worker recounts unread at send ("Sent you 2 new messages.") | `notification.service.ts`, `apps/worker/src/jobs/push.ts` |
| T20 | Matrix over 12 cases on Android and iPhone devices (D-P11-37) | `test/notifications-matrix.e2e.test.ts` |
| T21 | Privacy canary through message bodies, decline notes, rejection reasons and phone numbers; blocks either way for NTF-16, 17 and 18; a system notice still delivers | same file |
| T22 | `PUSH_LINK_ROUTES` and `routeForLink` with a test over every pushed code (D-P11-38); the mobile file check is in 6.6 | `packages/core/src/push.ts` |

### For phase 6.5

- The bell reads `GET /me/badges`; caps from `badgeText(count, 9 | 99)` in `@tatva/core`.
- Notice rows carry `event_code`, `event_group`, `stale`, `read_at` and `deep_link` from `GET /notifications`.

## Phase 6.5 (27 October 2026): the notification kit

| Task | What was built | Where |
|---|---|---|
| T23 | `NotificationRow`: group icon, stored title (500 while unread) and body clamped to two lines, time "4:12 pm" today then "Sat 3 Oct" (IST, `noticeTime`), bronze dot with the hidden word "Unread", stale lines, role tag for a dual-role member; plain text only | `components/notifications/NotificationKit.tsx`, `lib/dates.ts` |
| T24 | `A08Sheet` for each role, loading "Turning on", offline reason, denied variant with "Open phone settings" | same |
| T25 | A-19 parts: `PushStatusRow` (On, Off, Blocked), `ChoiceRow` (saving, "Saved", failure, four disabled reasons), `AlwaysOnRow` (lock, no Switch), `alwaysOnLabels` per role | same |
| T26 | `RolePromptDialog`, `PushOffBanner`, `noticeSide` | same |
| T27 | Bell store `useBellBadge`, `refreshBell`, `bellRead`, `useBellRefresh`, `bellLabel` ("99+"); the Messages tab keeps its inbox count (D-P11-11); API calls for list, read, badges, preferences and devices | `lib/notifications.ts` |
| T28 | Gallery section "Notifications (P11)" | `components/notifications/NotificationsKit.tsx`, `app/dev/kit.tsx` |

Copy is in `components/notifications/copy.ts`, exact from PART-6/03. Tests: `components/kit-p11.test.tsx` (23).

### For phase 6.6

- `notificationsApi.registerDevice` takes `RegisterDevice`; `refreshBell` is what a received push calls.
- `A08Sheet` takes `onAllow`, `onNotNow` and `onOpenSettings`, so the permission flow lives in `lib/push.ts`.

## Phase 6.6 (27 October 2026): push on Android and iPhone

| Task | What was built | Where |
|---|---|---|
| T29 | expo-notifications, expo-device, expo-application; app.config: the notifications plugin (icon, brand colour, default channel `general`), `android.googleServicesFile` from the EAS file variable `GOOGLE_SERVICES_JSON` when set, version 0.2.0; `google-services.json` ignored; resolved-config test | `app.config.ts`, `src/lib/app-config.test.ts` |
| T30 | `lib/push.ts`: Android channels (messages high, account, general), installation id in secure storage, `registerDevice` on launch, foreground and token change with or without a token, permission mapping (provisional on iPhone), `requestPermission`, `unregisterDevice` before sign-out | `src/lib/push.ts`, `src/lib/auth.tsx` |
| T31 | A-08 triggers and timing (D-P11-42) with `push_permission_prompted` and `push_permission_result` | `PushManager.tsx`, `ConversationScreen.tsx`, `DocumentsScreen.tsx` |
| T32 | Foreground banner off for the open thread; taps from cold and warm starts through `planTap` (unknown payloads open A-13, signed out signs in then opens, the other role asks first, consent and deletion gates win, NTF-70 opens the store or `/app/update`); mark read, `notification_opened` | `src/lib/push.ts`, `src/components/notifications/PushManager.tsx`, `src/app/app/update.tsx` |
| T33 | Version 0.2.0 (D-P11-39); A-16 re-reads on launch and foreground (D-P11-41) | `app.config.ts`, `package.json` |
| T34 | `push-deep-link.yaml` (written, `maestro check-syntax` OK, not run) | `apps/mobile/.maestro` |

Tests: `src/lib/push.test.ts` (21, every flow on Android and iOS), `src/lib/app-config.test.ts` (2).

### For phase 6.7

- `deviceState()` gives A-19 its status row; `offerPushPrompt(side, 'a19')` opens A-08 (or the denied variant) from A-19.
- `setOpenThread` is set by M-02; `bellRead` and `refreshBell` keep the bell right after reading.

## Phase 6.7 (27 October 2026): A-13, A-19, the bell and A-09 rows

| Task | What was built | Where |
|---|---|---|
| T35 | A-13: "Today" and "Earlier" (IST), paging with "Load more", "Mark all read" (hidden when none unread, off offline, failure toast), tap marks read and opens through `planTap` (role prompt for the other role), stale rows and the stale screen with "Back to notifications", empty, loading, error with "Try again", offline with "Last updated", the "New notifications" pill, the professional's push-off banner, `notification_opened` | `components/notifications/NotificationCentre.tsx`, `app/notifications.tsx` |
| T36 | A-19: status row from the phone's permission and the server's token, "You choose" with the messages switch (saving, "Saved" 2 s, failure toast), "Always on" rows with the locked toast, the closing line; never asked, blocked, offline, suspended, dual role, load failed | `components/notifications/PreferencesScreen.tsx`, `app/account/notifications.tsx` |
| T37 | A-09 "Notifications" group (homeowner "Notifications", professional "Notification preferences") before Privacy, as the account sheet; the bell with "Notifications, {n} unread" and the "99+" badge on the A-09 bar, professional home and portfolio (D-P11-45); bell refresh on mount, role change, foreground, push received, A-13 reads and leaving M-02 | `app/(tabs)/account.tsx`, `useBellAction.ts`, `app/(tabs)/_layout.tsx` |
| T38 | `notification-centre.yaml`, `notification-preferences.yaml` (written, syntax checked, not run) | `apps/mobile/.maestro` |

Tests: `src/lib/notification-screens.test.tsx` (19); `account-settings.test.tsx` updated for the bell and the new row.

### For phase 6.8

- The access sweep covers `/me/devices`, `/me/notification-preferences`, `/me/badges` and `/notifications`.
- Staging needs `PUSH_PROVIDER=expo` on the worker; the builds are 0.2.0.

## Phase 6.8 (27 October 2026): verify, deploy, builds, records

| Task | Result |
|---|---|
| T39 | Access sweep over every Part 6 route for signed out, staff, pending consent, active, suspended and deletion pending (`test/p11-access-sweep.e2e.test.ts`, 6); matrix, privacy and block suites from 6.4 green; the dead-letter rule `isDeadLetter` tested; Maestro `push-deep-link`, `notification-centre`, `notification-preferences` pass `maestro check-syntax` (not run) |
| T40 | `GET /me/devices` (own installations, never a token); `staging-act.mjs devices` and `notify-update` (prints the staff dry run, signs nobody in); argument tests |
| T41 | Every suite green: contracts 63, core 116, db 35, storage 6, tokens 4, web 225, worker 61 in `pnpm check`; mobile 1,014 and api 509 rerun alone after a parallel session's jest slowed the full run; scripts 7. The web app is unchanged in Part 6, so it was not rebuilt and Playwright was not run again |
| T42 | Pushed `80964c0`; `ci` 40488676384 and `images` 40488676509 success; staging api, worker and web on `80964c0` (SUCCESS); api log "applied: 0012"; worker "worker started" with `push="expo"` (`PUSH_PROVIDER=expo` set on the staging worker; no `EXPO_ACCESS_TOKEN`). Smoke: `/api/v1/health` and `/app/status` 200; `/notifications`, `GET` and `POST /me/devices`, `/me/badges`, `GET` and `PUT /me/notification-preferences`, `/conversations`, `/blocks` signed out 401 |
| T43 | iPhone: EAS build `97206ca5-77ef-4f5c-bb40-49397e0e2c52` (0.2.0, build 6) **errored**: the provisioning profile for `in.tatva.app.staging` has no Push Notifications capability and no `aps-environment` entitlement. Android: not started (D-P11-47) |
| T44 | Staging `app.versions` unchanged (D-P11-48) |
| T45 | `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-6-TEST-SCRIPT.md` for iPhone and Android |
| T46 | This record, the decision log, `development-phases.md` and `05-STATUS-AND-SEQUENCE.md` |

### Founder steps, in order

1. **iPhone profile and APNs key (one interactive command).** From `tatva-platform/apps/mobile`, signed in to Apple when asked:

   ```bash
   EAS_PROJECT_ID=568055cd-fd89-41f5-9ff1-a53900730f8a npx eas-cli build --platform ios --profile testflight --auto-submit-with-profile testflight
   ```

   Let EAS turn on Push Notifications for `in.tatva.app.staging`, make a new provisioning profile, and (when it offers) create and store the APNs push key. That build is TestFlight build 6 (0.2.0).
2. **Android.** Create a Firebase project with the Android app `in.tatva.app.staging`; add `google-services.json` as the EAS **file** variable `GOOGLE_SERVICES_JSON` in the `preview` environment; upload the FCM V1 service account key in expo.dev (Credentials, Android, `in.tatva.app.staging`). Then, from `apps/mobile`:

   ```bash
   EAS_PROJECT_ID=568055cd-fd89-41f5-9ff1-a53900730f8a npx eas-cli build --platform android --profile preview
   ```

   and let EAS create the Android keystore. The result is an APK install link.
3. **Versions on staging.** Once both 0.2.0 apps install: set `app.versions.latest` to 0.2.0 for both platforms, then `min_supported` to 0.2.0 (A-16 then asks build 5 to update).
4. **Walk** `PART-6-TEST-SCRIPT.md` on both phones.

### Bypasses still on (staging)

`OTP_TEST_CODE` test numbers; `MODERATION_PROVIDER=staff_review`; no staff account on staging, so the update-notice dry run waits for one (its count would be 0 today: no 0.2.0 phone has registered).

### REVIEW rows for the founder

D-P11-02, 03, 07, 16, 20, 21, 25, 29, 31, 35, 41, 45 (see `docs/decision-log.md`).

### For Part 7

P14 admin operations (NTF-34, 35, 36 copy is in the catalogue; staff sends for warnings, suspensions and reinstatements) and P15 analytics (`notification_sent` and the push events are written, never forwarded).
