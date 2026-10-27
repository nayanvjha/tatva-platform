# Phase MB-5 (Ideas search and related ideas): implementation record

Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/06_SEARCH_AND_RELATED_CONTENT_PROMPT.md`. Branch `mb-5-search-related`, stacked on `mb-4-ideas-feed` (`0d8b30b`), containing `main` at `47ab6fc` (P11 6.3); not merged, not pushed. Decisions `D-MB5-01` to `D-MB5-13`. No embeddings, no vector store, no ranking model, no search engine.

## Scope

`POST /ideas/search` (chips plus trigram text, the text only in the body), `GET /ideas/{id}/related` (four tiers with caps and a kill switch), search cursors that `GET /ideas` can continue, the C-03 search screen, search results on C-01 and the related rail on C-02. Every route answers 404 while `features.canvas` is off. Staff exclusions are MB-6 (AM-029).

| Task | What | Status |
|---|---|---|
| T01 | Prerequisites: MB-4 code on the stack (not on staging, D-RW-14); styles seeded `draft`; `search_text` kept by the MB-4 write path; next migration number not needed | DONE (table in the final report) |
| T02, T03 | Settings `ideas.search` and `ideas.related`, rate keys, `ROOM_SYNONYMS` in `packages/core/src/rooms.ts`, seed `011_mb5_search.sql` with about 33 search words | DONE `eaa2383` |
| T04 | `packages/core/src/ideas-search.ts`: phrase form, dictionary, chip extraction, caps, residual; 26 unit tests | DONE `eaa2383` |
| T05 | Contracts 0.27.0 to 0.28.0 (`IdeasSearchBody`, `IdeasSearchResult`, `Chip`, `RelatedIdeas`, two settings), OpenAPI regenerated, changelog | DONE `eaa2383` |
| T06, T07 | `IdeasSearchService` (dictionary cache, search, cursor continuation, related, timeout to 503), controller routes, rate limits, route coverage; e2e cases 1 to 22 in `test/ideas-search.e2e.test.ts` | DONE `25b2d0a` |
| T08 | MB-4 eligibility sweep extended to search and related | DONE `4acd087` |
| T09, T16 | `infra/load/explain-search.txt`, `ideas-search-run.mjs`, local load numbers; no index added (D-MB5-08) | DONE locally `ad4942e`; staging k6 NOT RUN |
| T10 to T12 | Mobile `lib/ideas.ts` (search, related, session search state), C-03 `SearchScreen` at `/canvas/search`, C-01 search mode, C-02 `RelatedRail` | DONE `12a5595` |
| T13 | Evaluation set `apps/api/test/ideas/eval/search-v1.json` (40 queries) with chip expectations in CI (`ideas-search-eval.e2e.test.ts`); `scripts/ideas-eval.mjs` for result ids | DONE `ad4942e`; result ids on staging NOT RUN |
| T14 | Rating round 1: `scripts/ideas-related-round.mjs`, `scripts/ideas-related-score.mjs` (10 tests), sheets in `TATVA-DOCS/21-AI-MOODBOARD-PLAN/pilot/related-v1/` | SCRIPTS AND SHEETS DONE; round PENDING (two staff) |
| T15 | OD-06 trigger written with the named blanks Y, M and N in `21/15` | DONE |
| T17 | Maestro `ideas-search.yaml` | WRITTEN, `maestro check-syntax` OK, not run (no simulator, founder rule) `28624d2` |
| T18 | Staging deploy, TestFlight build; walk script `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-5-TEST-SCRIPT.md` | Script DONE; deploy and build NOT RUN: branch not merged, staging deploys from `main` only (D-RW-14), W1 gate |
| T19 | This record, decisions, `21/08` B.2 and B.3, `21/12` §6.3, `21/14` AM-028, AM-031, AM-032 | DONE |

## Seed and settings (no migration)

`011_mb5_search.sql`, idempotent: `ideas.search` = `{min_chars 2, max_chars 100, similarity_threshold 0.3, word_similarity_threshold 0.6, statement_timeout_ms 2000}`; `ideas.related` = `{per_project 1, per_professional 2, page 8, enabled true}`; rate keys `ideas_search_guest_per_min` 60, `ideas_search_member_per_min` 300, `ideas_related_per_min` 120; search words such as jhoomar to chandelier, akhrot to walnut, pital and peetal to brass, gray to grey.

## Routes

- `POST /ideas/search` (optional session; body `{q, filters?, cursor?, limit?}`; 200 with `meta.interpreted`, `residual`, `result_count`, `truncated`; 400 `VALIDATION_FAILED` for six digits in a row, under 2 or over 100 characters, `INVALID_CURSOR`; 429; 503 on statement timeout).
- `GET /ideas/{id}/related` (optional session; at most 8; 404 for an ineligible or blocked seed; empty while `ideas.related.enabled` is false).
- `GET /ideas?cursor=` continues a search cursor; a search cursor together with filters is `INVALID_CURSOR`. Contract in `apps/api/src/modules/ideas/README.md`.

## App

- `app/canvas/search.tsx` and `components/ideas/SearchScreen.tsx` (C-03): text box with a 300 ms preview, room, style, trade and area filters, Only show before and after.
- `components/ideas/IdeasFeed.tsx`: search mode with "Showing ideas for", removable chips and Clear search; the search state lives in memory for the session only.
- `components/ideas/RelatedRail.tsx` on C-02: up to 8 tiles, skeleton, hidden when empty or switched off (D-MB5-11).
- 46 screen tests in `lib/ideas-screens.test.tsx` (MB-4 and MB-5).

## Gate

`pnpm check` exit 0 on 26 Oct 2026: 32 of 32 tasks; api 621, mobile 1,208, web 225, core 146, contracts 74, worker 75, db 57, storage 6, tokens 4; script tests pass.

## Local performance (not staging)

Apple M1, PostgreSQL 16, one API process, the 10,000-profile image seed plus `seed-10k-search.sql`. Single statement: chip-only 123 ms, text-only 259 ms, mixed 128 ms, related 244 ms. Load run 2 (20 s per row, 0 errors), p50 / p95 in ms:

| Clients | Chip-only | Text | Mixed | Related |
|---|---|---|---|---|
| 1 | 117 / 121 | 122 / 258 | 128 / 172 | 264 / 277 |
| 5 | 176 / 185 | 259 / 392 | 189 / 256 | 417 / 455 |
| 10 | 271 / 294 | 295 / 590 | 287 / 386 | 673 / 716 |
| 20 | 715 / 991 | 886 / 1,145 | 751 / 932 | 877 / 1,063 |

Run 1 on a busier machine missed the budget from five clients. The MVP-D-015 trigger is hit on this machine; follow-up MB-11 (D-MB5-10). Details in `infra/load/README.md`.

## Evaluation

- Chip recognition on the 40-query set: 1.0 (all expectations pass in CI). Zero-result rate 0.525 on the synthetic local seed, which carries few matching words; not a quality figure (`pilot/search-v1/local-seed-results.json`).
- Related round 1: PENDING. Precision at 5, 10, 20, nDCG at 10, per-tier precision and kappa are blank until two staff rate the 600 pairs, regenerated on staging supply.

## PENDING (human or deploy steps)

1. Rating round 1 by two staff, then `node scripts/ideas-related-score.mjs` and `pilot/related-v1/REPORT.md`; that fills Y in OD-06.
2. Product owner's margin M and founder's supply threshold N for OD-06.
3. Human relevance on the 40-query set and its result ids on staging (`scripts/ideas-eval.mjs`).
4. Merge, staging deploy, k6 on staging at 20 virtual users, TestFlight build.

## Rollback

`ideas.related.enabled = false` hides the rail without a deploy; `features.canvas` `{"enabled": false}` removes everything. No migration to undo; a bad search word or threshold is a seed re-run or a settings change.

## Founder walk

Pending merge and W1. Script: `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-5-TEST-SCRIPT.md`. Record the build number, the date, each step's result and screenshots here.
