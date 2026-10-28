# Analytics QA checklist

From 13 §6.2 (P15 7.9). Run it before any release that touches events, and in hardening. Each row says where the check already runs; a row marked "by hand" is done once per release on staging.

| # | Check (13 §6.2) | Where it is checked | How to run |
|---|---|---|---|
| 1 | Every in-scope event fires on its trigger | Server: `apps/api/test/analytics-events.e2e.test.ts` and each module's e2e; `apps/api/test/event-coverage.test.ts` finds an emitter for every server event. Client: the screen tests that assert `track` calls, and `apps/mobile/src/lib/screen-ids.test.tsx` for `screen_viewed` | `pnpm check` |
| 2 | Server events are transactional | The recorder writes inside the business transaction; `analytics-events.e2e.test.ts` shows a refused deletion leaves no event | `pnpm check` |
| 3 | No duplicates on retry | `event_id` is unique (`analytics_event_id_uq`); `notifications-events.e2e.test.ts` replays a batch | `pnpm check` |
| 4 | No personal data | `packages/contracts/src/events.test.ts` plants a phone, an email, a URL and free text into every prop of every event; `apps/api/test/analytics-privacy.test.ts` scans the catalogue | `pnpm check` |
| 5 | Search text absent | `search_performed` and `ideas_search_submitted` carry the length only; the gate refuses text in any prop | `pnpm check` |
| 6 | Consent gates forwarding | Applied at write (D-P15-16): `analytics-events.e2e.test.ts` (no analytics purpose and a withdrawal give `never`). No forwarder exists (D-P15-01) | `pnpm check` |
| 7 | Guest isolation | Guest rows are `held`; linking at sign-in and the refused claim of another person's id are in `analytics-events.e2e.test.ts`; unlinked guest ids are cleared after 30 days (`apps/worker/test/analytics-retention.test.ts`) | `pnpm check` |
| 8 | Staff isolation | `analytics_staff_ck`; the registry test (every staff event never forwarded); `admin_login` asserted `never` | `pnpm check` |
| 9 | Screen ids valid | `ScreenId` in contracts; the route table test checks every id | `pnpm check` |
| 10 | Properties sensible | Every prop is a strict schema (counts non-negative, enums, ranges); `occurred_at` clamped to the last 24 hours by `POST /events` | `pnpm check` |
| 11 | Measures resolve | `apps/api/test/saved-sql.test.ts` runs a00 to a08 on seeded data | `pnpm check`; then by hand on staging: `railway ssh --service api -- psql "$DATABASE_URL" -f docs/sql/a07-weekly-active.sql` and the others |
| 12 | Deletion path | J-10 clears `user_id` and turns props naming the person into "deleted" (`apps/worker/test/deletion.test.ts`) | `pnpm check`; by hand once per release: delete a staging test account and run a00 |

Every phase that adds or changes an event names it in its plan (template 04, section 9) and adds it to the registry with its schema version; the registry test fails on a name 13 does not list unless it is a recorded addition.
