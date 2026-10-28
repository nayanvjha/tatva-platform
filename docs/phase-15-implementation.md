# Phase 15 (P15 Analytics): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P15-PLAN.md` (27 Oct 2026, phase 7.0) and its gap tables `phases/.p15-gap-tables.md`. Built as Part 7 phases 7.8 and 7.9; checked in 7.10. Decisions continue as `D-P15-NN` in `docs/decision-log.md`.

## Scope

The launch measures in 13 §4 come from `analytics_events` and the product tables with saved SQL, with no personal data in any event and no row leaving India.

- **In:** the registry with versions; account, professional and staff server events; the emitter coverage test; the no-PII gate; staff and consent rules at write; internal-account exclusion; then (7.9) `screen_viewed` on every route, the missing client events, guest linking, the retention job, deletion props and saved SQL a01 to a08.
- **Out:** J-20 and PostHog (MVP-D-101, D-P15-01, DEFERRED to X5); dashboards and ADM-27; consultation, follow and Updates events (cut); Shop and order events; new AI events.

| Part 7 phase | What | Status |
|---|---|---|
| 7.8 | Registry, server events, coverage, gate, consent, internal accounts (T01 to T10) | IMPLEMENTED (this record) |
| 7.9 | Client events, screen ids, guest linking, retention, SQL (T11 to T20) | PLANNED |

## Gap table status (from `.p15-gap-tables.md`)

| Gap at 7.0 | Count then | After 7.8 |
|---|---|---|
| In scope, missing from the registry | 16 | 0: 9 account server events and `profile_completed`, `pro_profile_edited` added; `report_decided` and the 4 staff events were added in 7.1 |
| Registered server events with no emitter | 0 of 19 | 0 of 41 (`event-coverage.test.ts`) |
| Registered client events with no emitter | 7 | 6, for 7.9: `signup_started`, `otp_requested`, `otp_failed`, `ho_onboarding_step_completed`, `pro_onboarding_step_completed`, `error_shown` (`ho_onboarding_completed` removed, D-P15-05) |
| Cut events still registered | 2 | 0 (`consultation_join_clicked`, `updates_viewed` removed, D-P15-04) |
| Loose props | 4 | 0 (`trigger_event`, `stage`, `error_code`, `utm_*`, D-P15-08) |
| Routes with `screen_viewed` | 7 of 51 | unchanged, for 7.9 |

## Phase 7.8 (29 October 2026): registry, server events and privacy gates

- **Registry (T01, T02).** `packages/contracts/src/events.ts`:
  - `EVENT_SCHEMA_VERSION` for every client and server event; the four events whose props were tightened are at version 2. The API stores it on every server row; the app sends it (its empty map is gone, and `track` now takes a registered name only).
  - Removed `consultation_join_clicked`, `updates_viewed` and `ho_onboarding_completed`.
  - Tightened: `trigger_event` to the app's four A-08 triggers, `stage` to `HomeStage`, `error_code` to the API's codes plus the app's own four, `utm_*` refuses a run of 7 or more digits.
  - `ScreenId` accepts `AI-NN` (D-P15-06).
  - New server events: `otp_verified`, `signup_completed`, `login_completed`, `logout`, `consent_recorded`, `role_selected`, `role_switched`, `deletion_requested`, `deletion_cancelled`, `profile_completed`, `pro_profile_edited`.
  - `events.test.ts` checks the registry against all 65 rows of 13 §2.3: every in-scope name registered, nothing cut, every extra a recorded addition, names unique across client and server, a version, entity and actor for each, and staff events never forwarded.
- **Account events (T03).** In their transactions: sign-in (`otp_verified`, `login_completed` with `is_in_deletion_grace`), logout, consent given and withdrawn (`consent_recorded` per notice, with `is_reprompt`), roles (`role_selected`, `signup_completed` on the first, `role_switched`), deletion requested and cancelled. Never the phone, code, name or IP.
- **Professional events (T04).** `pro_profile_edited` for profile, categories, localities and services writes after onboarding (keys only); `profile_completed` the first time the missing list empties (D-P15-17).
- **Staff events (T05).** `admin_login` on every completed staff sign-in (enrolment or code). `user_suspended`, `user_reinstated`, `report_decided` and `data_request_resolved` were emitted in 7.3 to 7.5 and their tests stand.
- **Coverage (T06).** `apps/api/test/event-coverage.test.ts`: a static scan finds an emitter for each of the 41 server events (D-P15-18); the no-emitter list is empty.
- **No-PII gate (T07).** `events.test.ts` plants a 10-digit mobile, a +91 number, an email, a URL and 200 characters of free text into every prop of every event (and into a one-item array) and expects refusal; a self-check proves the gate catches a loose `z.string()`. A second test refuses any prop named like personal data (name, phone, email, address, note, message, text, query, title, caption, body, url) that accepts a string; counts and flags such as `has_note` and `query_length` pass. It runs in `pnpm check`, so in CI.
- **Consent and staff (T08).** A member's server and client rows are `pending` only while their latest analytics consent is given, else `never`, decided at write (D-P15-16); guests stay `held`; staff rows are `never` (the database check and the registry test).
- **Internal accounts (T09).** `docs/sql/a00-counted-events.sql`: the `internal` and `counted_events` CTEs every saved query in 7.9 starts from; staff rows and the ids in `analytics.internal_user_ids` are left out. Listing the founder's test users' ids on staging is a founder step (D-P15-15); no id is guessed.

### Tests added

- Contracts: `events.test.ts` (8).
- API: `analytics-events.e2e.test.ts` (account sign-up, sign-in, logout, roles, consent withdrawal, deletion with a refused attempt leaving no event; professional edits and completion; `admin_login`; a00; client consent), `event-coverage.test.ts` (2), and the recorder unit test for the no-consent case.

### For phase 7.9

- Client events still to send: `signup_started`, `otp_requested`, `otp_failed` (A-03, A-04), `pro_onboarding_step_completed` (P-01 to P-07), `ho_onboarding_step_completed` (H-04 `place` only), `error_shown` (codes only). `track` is now typed, so a new call cannot use an unregistered name.
- `screen_viewed` on every route through `screen-ids.ts` and one root hook; AI routes use AI-01 and AI-10.
- Saved SQL a01 to a08 start from a00's CTEs.
