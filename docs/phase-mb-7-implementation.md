# Phase MB-7 (preferences and relevance): implementation record

Branch `mb-7-preferences` on top of MB-6 (`b4c6571`), which contains `main` at `47ab6fc`. Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/08_PERSONALIZATION_PROMPT.md`. Built 26 October 2026; not merged, not on staging.

## Scope

| Task | What | Status |
|---|---|---|
| T01 | Inspection: `homeowner_profiles` is per account and erased by J-10; next migration 0019; the P8 analytics client exists (D-MB7-03); no member export builder at this commit | DONE |
| T02 | Migration `0019_canvas_prefs.sql` (two columns, cardinality CHECKs), Drizzle mirror (the `room_type` enum moved above `homeowner_profiles`), migrator tests | DONE `c6cc5c7` |
| T03 | Seed `013_mb7_settings.sql`: `features.canvas_prefs` `{"enabled": false}`, `ideas.prefs_min_first_page` 12; settings keys; `GET /app/flags` gains `canvas_prefs` | DONE `c6cc5c7` |
| T04 | Contracts 0.29.0 to 0.30.0: `CanvasPreferences`, `PutCanvasPreferences`, `IdeasQuery.prefs`, `FeedScope`, `IdeaList.meta.scope` and `widened`, `PREFS_TOO_MANY`, the seven client and two server events, `C-` and `B-` screen ids; changelog; OpenAPI regenerated | DONE `c6cc5c7` |
| T05 | `GET` and `PUT /me/canvas-preferences` (homeowner, active; 404 while off) | DONE `c6cc5c7` |
| T06 | Soft filter on `GET /ideas?prefs=1`: rooms OR styles narrow the candidate set before the one shared `FEED_ORDER`; page-1 widening; scope-bound cursors | DONE `c6cc5c7` |
| T07 | Server events `idea_impression` (per page) and `ideas_search_results` (first page) | DONE `c6cc5c7` |
| T08 | Privacy scan test over both catalogues; deletion test asserts the columns go with the profile | DONE `c6cc5c7` |
| T09 | Mobile: `canvas-prefs.ts` store and hook, `PreferencePicker`, `FeedScopeLine`, `CanvasPrefsRow` on Account, C-01 wiring, Maestro `canvas-prefs` | DONE `d5ac823` |
| T10 | Mobile analytics on Canvas and Boards: `useScreenViewed` (C-01, C-02, C-03, B-01, B-02, B-05, B-06), `canvas_feed_viewed`, `idea_opened`, `idea_saved`, `ideas_search_submitted`, `board_opened`, `prefs_set`, `prefs_cleared` | DONE `d5ac823` |
| T11 | Saved SQL M-01 to M-05, M-07 by scope, M-11 in `docs/sql/`; M-07 whole feed and M-10 stay in `infra/load/ideas-metrics.sql` | DONE (docs commit) |
| T12 | Rating round 2: `apps/api/test/ideas/eval/feed-prefs-v1.json`, `scripts/ideas-feed-prefs-round.mjs`, sheets in `TATVA-DOCS/21-AI-MOODBOARD-PLAN/pilot/related-v2/` | PREPARED, PENDING raters (D-MB7-10) |
| T13 | "See fewer like this" evaluation (below), D-MB7-02 | DONE |
| T14 | This record, D-MB7-01 to D-MB7-12, W1 note section 10, OD-13 note, `21/12` and `21/14` statuses, walk script | DONE |

## Storage decision

Two columns on `homeowner_profiles` (D-MB7-01): `preferred_style_ids uuid[] NOT NULL DEFAULT '{}'` and `preferred_room_types room_type[] NOT NULL DEFAULT '{}'`, each limited to 3 by CHECK. The API refuses more than 3 with `PREFS_TOO_MANY` and an inactive style with `VALIDATION_FAILED`; a style retired later is dropped from the scope when the feed is read. The profile row is created by the PUT if absent, as the profile code does. Preferences are personal data: J-10 erases them with the profile (worker deletion test). The member export bundle has no builder at this commit; when `data_requests` export is built it must include both columns.

## How the soft filter works

- The app sends `prefs=1` only when the switch is on, the member is a homeowner, preferences are saved and "Show everything" is not chosen. The server ignores `prefs` for guests, professionals and while `features.canvas_prefs` is off.
- The scope narrows the candidate set (room in the chosen rooms OR a project style in the chosen styles). The order is the same `FEED_ORDER` constant for every feed, so the relative order of any two tiles is identical for everyone (tested on the SQL text and end to end over three scopes).
- Page 1 widens to the whole feed when fewer than `ideas.prefs_min_first_page` (12) rows match; `meta.widened` is true and the app shows "Showing everything: not enough ... ideas yet". The next cursor is bound to a `widened_from` input, so page 2 continues the whole feed and never re-widens. A cursor replayed under another scope returns `INVALID_CURSOR`.
- `meta.scope` echoes the applied rooms and styles for the "Because you chose" line.

## Cold start

A homeowner with nothing saved sees the published order, unchanged. On a Canvas visit the picker opens at most once per session and in at most two sessions per device (D-MB7-06); Skip saves nothing on the server. Guests and professionals never see it.

## "See fewer like this": evaluation (prompt 08 section 5.6)

| Question | Finding |
|---|---|
| What it would do | A per-member signal on a tile that demotes similar ideas (same professional, room or style) in that member's feed |
| Conflict with the order rule | Demotion reorders the feed for one person. The published order rule (A2.2 row 1) says every viewer sees the same relative order; preferences in MB-7 only remove candidates. A demotion would also make the M-07 diversity measure viewer-dependent |
| Rule-compatible alternative | A per-member hide list: "Hide this idea" removes that one idea (and optionally that project) from the member's Ideas, search and related, never reordering anything else. It fits the existing block filter (`blocks` already removes content per viewer) |
| Privacy cost | Either option stores a per-member interaction list (personal data under DPDP): it needs export, J-10 erasure and a retention rule. The hide list stores fewer facts (idea ids only, no similarity profile) |
| Recommendation | Defer. If the founder wants it, build the hide list in a later phase behind its own switch. Recorded as D-MB7-02 (REVIEW) |

## Analytics shipped

Client (through `POST /events`, each with `screen_id` and `client_session_id`): `canvas_feed_viewed {}`, `idea_opened {idea_id, from}`, `idea_saved {idea_id, board_was_suggested}`, `ideas_search_submitted {chip_count, text_length}`, `board_opened {board_id, item_count}`, `prefs_set {style_count, room_count}`, `prefs_cleared {}`; plus `screen_viewed` on C-01, C-02, C-03, B-01, B-02, B-05, B-06. Server: `idea_impression {page_size, prefs_active, widened, cursor_depth}` (one row per page served, never per tile) and `ideas_search_results {result_count, chip_count}` (first page only). No typed text, no other member's id, no phone or name: `apps/api/test/analytics-privacy.test.ts` scans both catalogues and fails on a planted `query` string.

## Saved SQL (M-01 to M-11)

The seven new files in `docs/sql/` ran on 26 October 2026 against the local `tatva_load` database (migrated to 0019) with seven tagged synthetic analytics rows and one board, deleted after the run. Every query returned rows: M-01 1 session, median 30.0 s; M-02 1 search, 0 zero-result, 1 followed by an open; M-03 2 opened, 1 saved, 20 tiles, 5.00 saves per 100 tiles; M-04 1 member returned within 7 and 28 days; M-05 room strata over 34,935 ideas; M-07 40 distinct professionals per scope; M-11 0, 0, 0. These are fixture readings, not a baseline.

## Widened-page share on staging

Not run (D-MB7-12). After merge and the switch on in staging, read it with `SELECT avg((props->>'widened')::boolean::int) FROM analytics_events WHERE name = 'idea_impression' AND (props->>'prefs_active' = 'true' OR props->>'widened' = 'true')` and revisit D-MB7-04.

## Rating round 2

`TATVA-DOCS/21-AI-MOODBOARD-PLAN/pilot/related-v2/README.md`: related re-draw (30 seeds, 600 pairs), new `eval/feed-prefs/v1` (10 profiles, 200 pairs, M-07 20 of 20 per profile on the synthetic seed), search re-run command. PENDING: two staff raters, and round 1 is also unrated, so no comparison exists. No numeric target is set.

## Tests run

`pnpm check` on 26 October 2026 (Prettier, lint, typecheck, test, script tests), exit 0: contracts 74, tokens 4, core 160, storage 6, db 64, web 237, worker 81, mobile 1,221 in 61 suites, api 652 in 70 files, scripts 20. The first run failed one test, `mb2-foundation.e2e.test.ts` (it pinned the MB-2 `AppFlags` shape without `canvas_prefs`); the expectation was updated and the whole check re-run green. No load-only timeout occurred.

MB-7 tests: db migrator (0019), contracts (`AppFlags`), `mb7-prefs.e2e.test.ts` (8), `analytics-privacy.test.ts` (5), `ideas.query.test.ts` (order identity), `ideas.e2e.test.ts` meta, `mb2-foundation.e2e.test.ts` flags, route coverage, worker `deletion.test.ts`, mobile `canvas-prefs.test.tsx` (13), boards and ideas screen fixtures; Maestro `canvas-prefs` passes `maestro check-syntax`.

## Not done here

Staging migration and seed, the switch on in staging, the rollback rehearsal, EAS build and the founder's TestFlight walk (`TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-7-TEST-SCRIPT.md`) wait for merge and W1. Rating round 2 waits for real supply and two raters.

## Founder walk

Not yet walked.
