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
