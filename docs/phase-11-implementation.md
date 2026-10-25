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
| 6.2 | Devices, preferences, badges API (T07 to T12) | NOT STARTED |
| 6.3 | Outbox and push worker (T13 to T17) | NOT STARTED |
| 6.4 | Every notice wired (T18 to T22) | NOT STARTED |
| 6.5 | Kit (T23 to T28) | NOT STARTED |
| 6.6 | Push on Android and iPhone (T29 to T34) | NOT STARTED |
| 6.7 | A-13, A-19, bell (T35 to T38) | NOT STARTED |
| 6.8 | Verify, deploy, both builds, records (T39 to T46) | NOT STARTED |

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
