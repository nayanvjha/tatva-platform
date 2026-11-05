# Track C Part 3 (TC-3): content library, licence records and the rights-first reader

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-3/` (community run order step 12, `29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/prompts/PHASE-03-CONTENT-LIBRARY-AND-MEDIA.md`) |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC3-PLAN.md` |
| Branch | `track-c/tc3-content-library` in `/Volumes/Crucial/Tatva/.wt-track-c` (created in TC3.1) |
| Numbers | Migrations `0030` and `0031`; seed `023`; contracts at merge (0.45.0 or later) |
| Decisions | D-TC-37 to D-TC-58 (REVIEW) |
| Gate | `features.licensed_content` stays off everywhere; no external image is loaded; no live import |

## For phase TC3.0 (6 Nov 2026)

Planning only. No application code, migration or seed was written; nothing was committed, pushed or deployed; no `pnpm check` ran.

**Code read:** `main` at `009a156` (community Phase 1 merged; TB-3 merged at `99275f2`).

**What was planned** (`TC3-PLAN.md`):
- Full DDL for `0030_file_purpose_library_asset.sql` (the `library_asset` purpose) and `0031_content_library.sql`: enums `library_asset_status` (thirteen values) and `content_channel`; tables `content_sources`, `content_licences` (allowed-use flags, hotlink flag, expiry, review date; terms immutable by trigger, never deleted), `library_assets`, `library_asset_events` (append-only); the view `library_designs_eligible` (the one reader rule); the "Tatva library" holder user; grants (the worker gains `UPDATE (status, updated_at)` on `studio_designs` for the expiry sweep).
- Seed `023_library_settings.sql`: `library.min_long_edge` (1,200 and 1,600 px, PROPOSED), `library.import` (20 per run, PROPOSED), `library.two_person` (off), `limits.rate.library_import_per_hour` (1, PROPOSED estimate). Settings count 64 to 67.
- The status graph as one pure function in `packages/core`, with an edge table and named missing items; publish creates or updates a `licensed` Studio design.
- Eighteen admin routes under `/admin/studio/library/` and two member routes, `GET /studio/feed` and `GET /studio/library-designs/:id`; a paper proof that `GET /studio/designs`, its detail, `POST /studio/search`, `GET /canvas/feed` and `GET /ideas` do not change.
- Worker jobs J-35 (expiry, hourly), J-34 extension, J-36 (import; refuses production and refuses while the switch is off; fixture adapter only), J-12 minimum size.
- Takedown through existing removal requests; minimal console pages ADM-30 to ADM-32; a staging-only pilot script for one Tatva editorial test design.
- A walk of 12 steps (estimate), tasks T01 to T31, risks and cuts, TC3-Q1 to TC3-Q7.

**Holder-user reader walk:** every non-test reader of `owner_user_id` was checked (`TC3-PLAN.md` section 8). Guards are needed in the deletion service and job, the people lists, account actions and sign-in; the duplicate checks benefit; the other readers use their own tables' owners. Relaxing `files.owner_user_id` was rejected.

**Facts changed since the Part folder was written (5 Nov):** migrations now run to 0029 and seeds to 022 on main; contracts 0.44.0, so TC-3 takes 0.45.0 or later; settings count 64 (`packages/db/src/migrator.test.ts:113`). No other cited file changed. `02-FACTS-DECISIONS-AND-DEFAULTS.md` is updated.

**Settled in planning beyond the first draft:** no `contact` column on sources; `evidence_file_id` restricts deletion; one view for the reader rule; the style filter excludes library designs; no real provider adapter; no separate hotlink error code.

**Numbers:** `0030`, `0031` and seed `023` confirmed in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.

**Waiting on the founder:** TC3-Q1 to TC3-Q7 (defaults built if no answer); counsel and provider gates before any switch-on.

## For phase TC3.1 (6 Nov 2026)

Schema and rights record. Branch `track-c/tc3-content-library` in `.wt-track-c`, cut from `main` at `0fdcdea` (already created before this phase, so step 1's switch was skipped). Nothing pushed, merged or deployed; no `pnpm check` ran (only the touched packages' tests, typecheck and lint).

**Migrations and seed**
- `packages/db/migrations/0030_file_purpose_library_asset.sql`: the one `ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'library_asset'`, nothing else.
- `packages/db/migrations/0031_content_library.sql`: enums `library_asset_status` (thirteen values) and `content_channel`; tables `content_sources`, `content_licences`, `library_assets`, `library_asset_events`; the licence guard trigger (terms immutable, `expires_at` only earlier, never deleted); the view `library_designs_eligible`; the "Tatva library" holder user `7a7e11b0-0000-4000-8000-000000000001` (`+910000099999`, suspended, reason `other`); grants as the plan, including the worker's `UPDATE (status, updated_at)` on `studio_designs`.
- `packages/db/seeds/023_library_settings.sql`: `library.min_long_edge` (1,200 feed and 1,600 editorial px, PROPOSED), `library.import` (`max_per_run` 20, PROPOSED), `library.two_person` (off), and `limits.rate.library_import_per_hour` 1 (PROPOSED estimate). **Settings count after seed 023: 67** (64 on main plus three new keys; the `limits.rate` addition is a key inside an existing row).

**Tables added (four):** `content_sources`, `content_licences`, `library_assets`, `library_asset_events`. `ALL_TABLES` gains them as `M14_LIBRARY_TABLES`; the Drizzle mirror in `packages/db/src/schema.ts` has the two enums, four tables, the `library_asset` purpose and `LIBRARY_HOLDER_USER_ID` (also exported from `@tatva/db`). The view is read with raw SQL and has no mirror.

**Contracts:** `FilePurpose` and `SERVER_ONLY_PURPOSES` gain `library_asset`; `LicenceId` gains the four agreement names; `RightsRecord` gains `allowed_ai_features`, `allowed_ai_training`, `hotlink_only`, `licence_record_id`; `library.ts` gains the four row shapes and three small enums; the `LibraryStatus.licensed_content` comment is reworded (X-14). CHANGELOG under "Unreleased (track C, part 3)". The generated OpenAPI document is unchanged.

**Core:** `rightsCompleteness` checks a `licensed` file under an agreement licence against a new list (`licence_id`, `licence_record_id`, `author`, `attribution_text`, `review_due_at`); `RIGHTS_REQUIRED` is unchanged, so provider and Tatva-owned verdicts, `SAMPLE_RIGHTS` and the MB-6 fixtures keep their results. New exports `AGREEMENT_LICENCES`, `AGREEMENT_RIGHTS_REQUIRED`.

**Tests (touched packages):** `@tatva/db` 131 (main 117), `@tatva/core` 214 (main 208), `@tatva/contracts` 165 (main 159); typecheck and lint clean in all three. The db cases cover each schema invariant: source and URL never-list, the thirteen licence names and NC, ND and never-list refusals, attribution required, licence terms immutable with expiry only earlier, no licence delete (no grant for `tatva_admin`, trigger refuses everyone), each status CHECK on `library_assets`, title and summary lengths, one asset per file, events append-only for every role, the exact grant matrix, the view's gates (asset or licence expired, file not approved, design hidden, takedown, external file only with the switch on), and the holder user.

**Holder-user trigger check (open in the plan):** the only non-internal trigger on `users` is `users_set_updated_at` (BEFORE UPDATE, 0001); there is no rule on `users`. A test lists every foreign key that references `users(id)` and confirms no row in any of those tables points at the holder after the migration. Inserting the holder creates no other rows.

**Where the build departs from the plan**
- `content_licences.created_by_staff` is `ON DELETE RESTRICT`, not `SET NULL`. It is one of the guarded columns, so a `SET NULL` cascade would be refused by the guard trigger, the same reason the plan gives for `evidence_file_id`. No code deletes staff rows (grep, 6 Nov 2026).
- The plan's separate `GRANT SELECT ON library_asset_events ... TO tatva_admin` repeated a grant already given; it is folded into one line. Grants are otherwise as written.
- The phase file says "a file is required from licensed onward"; the plan's DDL (`library_assets_file_ck`) and graph allow `licensed` without a file (an asset is created in `licensed`, then uploaded). The DDL was kept; the test proves a file is required from `uploaded` onward.

**Left for TC3.2:** the status graph function, services and routes; the setting keys for the new settings in `apps/api/src/modules/settings/keys.ts`; holder guards in deletion, people lists, account actions and sign-in; API and worker test suites that truncate or count `users` should be checked against the holder row when the full check runs.
