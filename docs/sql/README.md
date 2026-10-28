# Saved SQL

Read-only queries for the content and moderation dashboards. P15 has not chosen a dashboard
location yet, so they live here (MB-6, prompt 07 section 5.9); the MB-4 Ideas metrics stay in
`infra/load/ideas-metrics.sql`. Run any of them with `psql "$DATABASE_URL" -f docs/sql/<file>`;
none writes. Each was run on a migrated and seeded local database with a small fixture on
26 October 2026 (phase record, MB-6).

| File | Metric | What it answers | Notes |
|---|---|---|---|
| `m08-duplicate-rate.sql` | M-08 | Share of the last 30 days' images that match another owner's image, exact (sha256) or near (pHash within `media.phash_hamming_max`) | The threshold is a placeholder (D-MB6-03) until measured on the evaluation set |
| `m09-rights-completeness.sql` | M-09 | Licensed and Tatva-owned files with every required rights field, and any incomplete one that is public (should be 0) | The field lists match `packages/core` `rightsCompleteness`; empty until OD-01 admits a second source kind |
| `ideas-exclusions.sql` | none | Ideas exclusions and inclusions in 90 days by reason category, plus how many are excluded now | Reasons are free text, so the category is a keyword match; unmatched is "other" |
| `removal-requests.sql` | none | Removal requests by kind: met, late, open on time, overdue, acknowledged late, removed, median hours to resolve | Clocks from `moderation.rights_ack_hours` and `moderation.rights_resolve_hours` (counsel to confirm) |
| `tag-removals.sql` | none | Staff tag removals per week for 12 weeks with the most removed tag | Reads `audit_log` `tag.remove`; the tag name is in `before.tag_name` from MB-6 on |

## MB-7 moodboard measures (prompt 08 MB-7-T11; 21/12 section 1)

Each was run on 26 October 2026 against the local `tatva_load` database (the 10,000-profile Ideas
seed, migrated to 0019) with seven synthetic analytics rows and one board, all tagged and deleted
after the run (phase record, MB-7). M-07 and M-10 for the whole feed stay in
`infra/load/ideas-metrics.sql` (MB-4); M-06 is measured by tooling (21/12 section 7); M-08 and M-09
are MB-6's.

| File | Metric | What it answers | Notes |
|---|---|---|---|
| `m01-time-to-first-inspiration.sql` | M-01 | Median and p75 seconds from the first `canvas_feed_viewed` in a client session to the first `idea_opened` or `idea_saved` | Session is `props.client_session_id`; no person identified |
| `m02-search-success.sql` | M-02 | Searches, zero-result share, searches followed within 2 minutes by an idea opened from search | `ideas_search_results` (server) carries counts only; guests are counted but never matched |
| `m03-save-conversion.sql` | M-03 | Saves per idea opened, saves per 100 tiles served, saves to the suggested board | Tiles served are `idea_impression.page_size` summed (one row per page) |
| `m04-board-return.sql` | M-04 | Boards per owner, owners who open a board again within 7 and 28 days of their first board | Creation from `boards.created_at`; opens from `board_opened` |
| `m05-rating-input.sql` | M-05 input | Main photos and photos with an active style per room type (the rating rounds' strata) | Ratings are human: `pilot/related-v1`, `pilot/related-v2` |
| `m07-diversity-by-scope.sql` | M-07 | Distinct professionals in the first 40 tiles, whole feed and each single-room preference scope | The published order is unchanged by preferences, so the round-robin holds |
| `m11-share-and-open.sql` | M-11 | Boards with items, conversation shares in 28 days, shares the recipient opened | Opens from `shared_board_opened` (MB-3, server) |

## P15 launch measures (13 §4; P15 7.9)

Every query starts from `a00`'s two CTEs: `internal` (the ids in `analytics.internal_user_ids`) and `counted_events` (member and guest rows, internal accounts and staff rows out). `a05` and `a06` read staff rows on purpose, for staff work. Windows marked PROPOSED in 13 are the intervals at the top of each query; change them to read another period. `apps/api/test/saved-sql.test.ts` runs each one on a seeded database in `pnpm check` (row counts on that seed in `docs/phase-15-implementation.md`).

| File | 13 | What it answers |
|---|---|---|
| `a00-counted-events.sql` | §4 exclusions | Events and members per name after the exclusions; the base of every other query |
| `a01-pro-activation.sql` | §4.1 | The seven-step professional activation funnel for professionals who joined in 90 days, each step within 30 days |
| `a02-search-success.sql` | §4.2 | Search success, no-result and unmatched-query rates per week for 12 weeks |
| `a03-search-to-enquiry.sql` | §4.2 | Looked, found, viewed, checked, contacted in 7 days; pair-level view to enquiry; sign-in wall loss |
| `a04-enquiry-response.sql` | §4.3 | Response, decline and unanswered rates within 48 hours; median first-reply seconds |
| `a05-verification-ops.sql` | §4.5 | Queue size and age; decisions by outcome; median hours to decision; resubmissions |
| `a06-moderation.sql` | §4.6 | Reports per 1,000 messages; decisions, upheld, median hours; blocks per 1,000 enquiries; suspensions; held images |
| `a07-weekly-active.sql` | §4.7 | Weekly active members by role for 12 weeks, 13's passive events left out (Canvas, Ideas and Boards count, D-P15-11) |
| `a08-supply-density.sql` | §4.8 | Verified professionals by primary category against its target, pending, and searches with no results |

