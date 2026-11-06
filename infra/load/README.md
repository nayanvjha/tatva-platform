# Discovery load test (P8.5-02; DISCOVERY-017, PERF-02)

Local only. Never point any of this at staging or production: `seed-10k.sql` writes 10,000 fake
professionals and turns the per-IP limits off.

## Run

1. A throwaway database next to the local one:
   `psql postgres://postgres@127.0.0.1:5433/postgres -c "CREATE DATABASE tatva_load"`
2. `DATABASE_URL=postgres://postgres@127.0.0.1:5433/tatva_load pnpm db:migrate` and `pnpm db:seed`
   with the same `DATABASE_URL`.
3. `psql postgres://postgres@127.0.0.1:5433/tatva_load -f infra/load/seed-10k.sql`
4. An API on that database (from `apps/api`, after `pnpm build`):
   `DATABASE_URL=postgres://postgres@127.0.0.1:5433/tatva_load PORT=4010 VALKEY_URL=redis://127.0.0.1:6380/15 node --env-file-if-exists=.env dist/main.js`
5. `k6 run infra/load/discovery.js`, or without k6: `node infra/load/run.mjs http://127.0.0.1:4010/api/v1 30 20`
   (seconds, concurrent clients). Both send 60% `GET /professionals` with random trade, area and
   experience filters and 40% `POST /professionals/search` with eight terms (names, trades,
   areas, and terms with no match), some with an area.
6. Drop the database afterwards: `DROP DATABASE tatva_load`.

## Results, 22 October 2026 (Apple M1, local PostgreSQL 16.14 and Valkey, one API process)

k6 is not installed on this machine, so the numbers come from `run.mjs` with the same mix.
Budget: p95 under 500 ms.

| Clients | List p95 | Search p95 | Errors | Requests per second |
|---|---|---|---|---|
| 1 | 26 ms | 103 ms | 0 | 32 |
| 5 | 69 ms | 177 ms | 0 | 78 |
| 10 | 145 ms | 246 ms | 0 | 83 |
| 20 | 266 ms | 407 ms | 0 | 86 |

Before tuning, at 20 clients: list p95 2,368 ms, search p95 4,092 ms, and 75 searches over the
2-second statement timeout (503). What changed (D-P8-126):

1. The visibility rule's "holds an active category" check: two `EXISTS` instead of one with an
   `OR` inside (68 ms to 13 ms for the unfiltered list).
2. Search: the trigram index through `<%` with the thresholds from `settings.discovery.search`
   set per transaction, and only the candidates it returns are scored.
3. The first page's `result_count` from a window over the same scan instead of a second scan.
4. The listed-category rule stops counting at `min_public_per_category`; the zero-result
   suggestions join on one membership list instead of an `OR`.

`explain.txt` holds the plans: the name search uses `professionals_search_trgm`.

## Ideas feed (MB-4, 26 October 2026)

Same throwaway-database steps as above, plus `psql .../tatva_load -f infra/load/seed-10k-images.sql`
after `seed-10k.sql` (0 to 5 more photos per project, so 1 to 6; rooms spread; WebP rung sizes;
`features.canvas` on; Ideas buckets opened). Then `node infra/load/ideas-run.mjs <base> <seconds> <clients>`:
50% page 1, 20% page 5 by cursor chain, 20% a room filter, 10% detail. `explain-ideas.txt` holds the
plans; `ideas-metrics.sql` the bytes, diversity and freshness figures.

Local numbers (Apple M1, PostgreSQL 16.14, one API process; 34,786 eligible photos from 10,000
professionals). Not staging: staging has no verified professionals (MB-0). Budget p95 500 ms.

| Clients | Page 1 p95 | Page 5 p95 | Room p95 | Detail p95 | Errors |
|---|---|---|---|---|---|
| 1 | 134 ms | 137 ms | 116 ms | 120 ms | 0 |
| 5 | 223 ms | 222 ms | 198 ms | 180 ms | 0 |
| 10 | 348 ms | 358 ms | 301 ms | 308 ms | 0 |
| 20 | 820 ms | 853 ms | 814 ms | 813 ms | 0 |

The budget is met to 10 concurrent clients and missed at 20. The cost is the view's two windows
(main photo per project, newest publication per professional) over every eligible photo on every
request. Two changes are in (D-MB4-08): the page is cut before any join (single page 467 ms to
317 ms), and the transaction sets `work_mem = 8MB` so the windows stop spilling (317 ms to 124 ms).
The next step, materialising the order keys (J-23 or a `pro_newest` column kept on publish), is
recorded for MB-11 and not built here (prompt 05 section 6).

Page weight on the seed: 20 `w400` tiles 632,433 bytes (synthetic sizes, 22 to 40 KB each) plus
19,280 bytes of JSON. M-07: 40 distinct professionals in the first 40 tiles. M-10: not meaningful on a
seed (everything was just published).

## Ideas search and related (MB-5, 26 October 2026)

After the MB-4 steps, `psql .../tatva_load -f infra/load/seed-10k-search.sql` (search text like the
service composes, five styles active, about 40% of projects tagged, search and related buckets opened).
Plans: `node infra/load/explain-search.mjs <DATABASE_URL> > infra/load/explain-search.txt` compiles the
shipped SQL from `apps/api/dist`. Load: `node infra/load/ideas-search-run.mjs <base> <seconds> <clients>`
(30% chip-only search, 30% text search, 20% mixed search, 20% related).

Single statement on the seed (EXPLAIN ANALYZE): chip-only 123 ms, text-only 259 ms, mixed 128 ms,
related 244 ms. The text match uses `portfolio_projects_search_trgm_idx` for a selective word (19 ms for
"teak") and a sequential scan when a word matches about a fifth of the projects (planner choice at 10,000
rows); no index was added (D-MB5-08).

Load, Apple M1, one API process, 20 seconds per row (local numbers, not staging). Budget 500 ms p95
(MVP-D-015). No errors in the rows below.

Run 2 (the record), machine load average about 3 at the start, p50 / p95 in ms:

| Clients | Chip-only | Text | Mixed | Related |
|---|---|---|---|---|
| 1 | 117 / 121 | 122 / 258 | 128 / 172 | 264 / 277 |
| 5 | 176 / 185 | 259 / 392 | 189 / 256 | 417 / 455 |
| 10 | 271 / 294 | 295 / 590 | 287 / 386 | 673 / 716 |
| 20 | 715 / 991 | 886 / 1,145 | 751 / 932 | 877 / 1,063 |

Run 1, machine load average 13 from other processes, p95 only in ms: 1 client 123, 259, 172, 276;
5 clients 291, 542, 363, 635; 10 clients 549, 948, 653, 1,051; 20 clients 1,005, 1,221, 1,146, 1,070.

In run 2 the budget holds to five clients for every kind and to ten for chip-only and mixed search;
text search and related miss it at ten, everything at twenty. The MVP-D-015 trigger is hit on this
machine; the follow-up is MB-11 (stored sort keys for the view, a cheaper related candidate set), not a
search engine (D-MB5-10). The first 10- and 20-client runs showed 429s from the member search bucket,
which the seed now opens.

## Design Studio feed (TC-1, 2 November 2026)

Same throwaway-database steps (`tatva_tc1load`): migrate, seed, `seed-10k.sql`, `seed-10k-images.sql`
(34,931 eligible ideas), then 2,000 published Studio designs over the first 2,000 ideas by id, ten per
category in turn, `features.studio` on and the Studio buckets opened by SQL (the staging-only Studio
seed cannot run locally: it needs Railway's https bucket). Then
`node infra/load/studio-run.mjs <base> <seconds> <clients>`: 50% page 1, 20% page 2, 20% a category,
10% detail. `explain-studio.txt` holds the feed plan.

Local numbers (Apple M1, PostgreSQL 16, one API process). Budget p95 500 ms (D-TC-06).

| Clients | Page 1 p50 / p95 | Page 2 p95 | Category p95 | Detail p50 / p95 | Errors |
|---|---|---|---|---|---|
| 1 (5 s) | 152 / 155 ms | 158 ms | 154 ms | 291 / 315 ms | 0 |
| 5 (30 s) | 236 / 271 ms | 274 ms | 288 ms | 452 / 503 ms | 0 |
| 20 (60 s) | 1,090 / 1,882 ms | 1,705 ms | 2,202 ms | 1,781 / 2,566 ms | 0 |

Missed at 20 clients. Cause in the plan: the feed joins the whole `ideas` view, which ranks all 34,931
eligible ideas (two sorts spilling about 5 MB to disk, about 206 ms for one query) before keeping 21
rows. Handed to TC-2 (backlog TRACK-C): select the page of designs first, then apply the eligibility
rule to those rows only.

## Design Studio feed after the TC-2 speed fix (TC2.1, 3 November 2026)

The same steps in a throwaway database `tatva_tc2load` (dropped afterwards): migrate (to 0028), seed,
`seed-10k.sql`, `seed-10k-images.sql` (34,785 eligible ideas this run), then 2,000 published designs over
the first 2,000 ideas by id, ten per category in turn, `features.studio` on and the Studio buckets opened.
Same runner and mix. `explain-studio-tc2.txt` holds the new page 1 plan: an index scan on
`studio_designs_feed_idx`, primary-key checks against `ideas_eligible` per candidate, and `is_main` and
`pro_newest` for the 21 page rows only (D-TC-12, D-TC-21). The detail's related rail is inside the detail
figures.

Local numbers (Apple M1, PostgreSQL 16, one API process). Budget p95 500 ms (D-TC-06).

| Clients | Page 1 p50 / p95 | Page 2 p95 | Category p95 | Detail p50 / p95 | Errors |
|---|---|---|---|---|---|
| 1 (5 s) | 21 / 26 ms | 28 ms | 27 ms | 26 / 38 ms | 0 |
| 5 (30 s) | 31 / 41 ms | 43 ms | 44 ms | 41 / 53 ms | 0 |
| 20 (60 s) | 117 / 168 ms | 162 ms | 207 ms | 159 / 221 ms | 0 |

Met at 20 clients on every Studio route (TC-1: page 1 p95 1,882 ms, detail 2,566 ms). A first run had the
detail at 590 ms p95: for one row the planner hashed the whole eligible set; a per-row LATERAL lookup with
`LIMIT 1` took the detail query from 118 ms to 1.7 ms. Backlog C-BL-01 is closed. The Ideas feed itself is
unchanged (its order needs the windows over every photo); the one feed inherits it (backlog C-BL-02).


## Design Studio search, find and category feed (TC4.6, 6 November 2026)

Throwaway database `tatva_tc4load` (dropped afterwards): migrate (to 0032), seed (001 to 024),
`seed-10k.sql`, `seed-10k-images.sql`, `seed-10k-search.sql`, then `seed-studio-find.sql`: 2,000 published
designs over the first 2,000 eligible ideas by id, ten per active category in turn (the TC2.1 method),
their search text filled, a fixture set of `file_tags` and `file_colour_families` rows on the eligible
photos' files, `features.studio` and `features.studio_facets` on, the Studio buckets opened. No library
designs (the library branch runs and returns no rows).

Seeded counts: 10,000 professionals and projects; 35,173 eligible ideas (one file each); 10 active Studio
categories with 200 designs each; 5 active styles, 4,027 project style rows (798 of the design photos'
projects styled); material `file_tags` 14,035 visible (confirmed or professional) and 7,063
`model_suggested`; colour family `file_tags` 10,650 confirmed; `file_colour_families` 42,318 rows (two
families on about 60% of files). On the 2,000 design photos: 813 visible material rows, 1,206 files with
measured colours.

Plans: `node infra/load/explain-studio-find.mjs <DATABASE_URL> > infra/load/explain-studio-find.txt`
(compiled from `apps/api/dist`, with the service's transaction settings). Single statement on the seed:
find chip-only (living, widened) 25.1 ms; chips plus style (library branch off) 6.3 ms; text "warm
wooden" 40.9 ms; text "teak" 55.4 ms; room plus material facet 6.3 ms; room plus colour facet (tag or
measured) 8.2 ms; the category feed page query 2.2 ms; the capped style count 3.2 ms. The text match is
a sequential scan of `studio_designs` with `<%` as a filter: the planner does not pick
`studio_designs_search_trgm_idx` at 2,000 designs.

Index check (X-4): in the material facet plan the candidates come from `studio_designs`, so the planner
probes `file_tags_pkey (file_id, tag_id)` once per candidate (2,011 probes, about 1 microsecond each)
rather than `file_tags_tag_visible_idx`. In the colour facet plan (tag OR measured) and in the bare
`EXISTS` probe it reads `file_tags_tag_visible_idx` (index only scan on `tag_id`, `source <>
'model_suggested'` as the partial predicate) and `file_colour_families_tag_idx`. Both paths are indexed
and the facet cases are the cheapest find cases; no index was added.

Load: `node infra/load/studio-find-run.mjs <base> <seconds> <clients>`, guests, mix 20% find chip-only,
20% find text (eight phrases, one with no match), 15% find chips plus a facet (half material, half
colour), 10% find people scope, 20% suggest, 15% `GET /studio/feed?category=`.

Local, Apple M1, PostgreSQL 16, one API process, 6 November 2026. Budget p95 500 ms (D-TC-06).
p50 / p95 in ms, 0 errors in every row.

| Clients | Find chips | Find text | Find facet | Find people | Suggest | Category feed |
|---|---|---|---|---|---|---|
| 1 (5 s) | 23 / 39 | 25 / 64 | 26 / 36 | 58 / 105 | 2 / 2 | 19 / 20 |
| 5 (30 s) | 41 / 69 | 38 / 98 | 41 / 55 | 76 / 154 | 3 / 4 | 30 / 40 |
| 20 (60 s) | 148 / 194 | 149 / 246 | 164 / 214 | 149 / 260 | 5 / 17 | 146 / 193 |

Met at 20 clients for every kind, text search included (F-25: Ideas text search missed at 10 and 20 in
MB-5; Studio text runs over 2,000 designs, not 10,000 projects). A second 20-client run (start load
average about 9) gave the same p95 within 10 ms: 198, 245, 213, 271, 17, 192.

Style counts on ST-04 (D-TC-68): `style-counts.mjs` holds the candidate query (newest 1,000 eligible
idea designs in the category, counts per active style capped at 100). Timed on the database directly,
one connection per client, nothing else running:
`node infra/load/studio-find-run.mjs styles <DATABASE_URL> <seconds> <clients>`. p50 / p95: 1 client
(5 s) 4 / 4 ms; 5 clients (30 s) 7 / 8 ms; 20 clients (60 s) 9 / 134 ms (run twice, 134 both times; the
20 closed-loop connections saturate the eight cores). The rule is p95 under 50 ms at 20 clients, so the
counts do not ship: ST-04 shows no style counts and `GET /studio/categories/:slug/styles` is
not built.

## Design Studio detail reads (TC5.5, 6 November 2026)

Throwaway database `tatva_tc5load` (dropped afterwards, its Valkey database 15 flushed): migrate (to
0032), seed (001 to 025, settings 72), `seed-10k.sql`, `seed-10k-images.sql`, `seed-10k-search.sql`,
`seed-studio-find.sql` (the TC4.6 data: 2,000 published idea designs, ten per active category in turn),
then the new `seed-studio-detail.sql`. seed-10k gives every professional one project, so "From
{first}" would always be empty; the new file moves the projects of designed photos to fewer makers: 60
projects to one busy maker, 500 to 100 makers with 5 each. No library designs (the library branch of
the three routes is not measured).

Seeded counts: 10,000 professionals and projects; 35,313 eligible ideas; 2,000 published idea designs;
1,369 makers with a design: one with 60 projects and 69 designs, 100 with 5 projects, 1,268 with one
project. `library_designs_eligible` 0.

Plans: `node infra/load/explain-studio-detail.mjs <DATABASE_URL> > infra/load/explain-studio-same-maker.txt`
(compiled from `apps/api/dist`, work_mem 8MB as the service sets). Single statement on the seed, after
the fix below: same-maker for the busiest maker 29.8 ms (29.2 ms with a signed-in viewer's blocks), for
a maker with one design 2.4 ms; the detail row every route starts from 1.4 ms; the attribution kind
facts 0.03 ms; the community saved check 0.02 ms.

Fixed in this phase (TC5.5): the first `studioSameMakerQuery` took 156 ms for the busiest maker and
101 ms for a maker with one design. Its base row joined `ideas_eligible` directly, which hashed the whole
eligible set (62 ms); the maker's designs were found by checking every published design against the
view; and every candidate got `decorate`'s window lookups. Now the base row is a LATERAL primary key
lookup (as `decorate` does), the maker's designs are driven from `portfolio_projects` and
`portfolio_images` by index with the base row's ids as parameters, and only the page (at most 6 rows)
is decorated. Same answer; `studio-detail-tc5.e2e.test.ts` (26) passes unchanged.

Load: `node infra/load/studio-detail-run.mjs <base> <DATABASE_URL> <seconds> <clients>`, guests,
the three routes in equal shares, designs drawn from all 2,000 (nine in ten) or the busiest maker's
(one in ten; its same-maker calls reported apart as "busy").

Local, Apple M1 (8 cores, 8 GB), PostgreSQL 16.14, one API process, 6 November 2026; no check running
(start load average 1.2 for 1 and 5 clients, 3.0 for 20). Budget p95 500 ms (D-TC-06). p50 / p95 in
ms, 0 errors in every row.

| Clients | Attribution | Community | Same-maker | Same-maker, busiest maker |
|---|---|---|---|---|
| 1 (5 s) | 9 / 11 | 9 / 11 | 23 / 45 | 46 / 47 |
| 5 (30 s) | 16 / 19 | 14 / 17 | 39 / 72 | 75 / 86 |
| 20 (60 s) | 74 / 96 | 47 / 64 | 116 / 178 | 174 / 210 |

Met at 20 clients for every route. Guests only, so `community` never ran the saved check (0.02 ms on
its own in the plan above).

## Track C hardening baseline (TC14.1, 6 November 2026)

Every built Studio and Canvas route (D-TC-105), guests and signed-in members, before any TC-14 fix.

### Conditions

- Local only. Machine `sysctl -n machdep.cpu.brand_string` = Apple M1, 8 cores, 8 GB; PostgreSQL 16.14
  (Homebrew, `work_mem` 4MB by default, 8MB set per feed transaction by the service); Valkey on 6380
  (database 15); one API process (`node dist/main.js`, `APP_ENV=local`, `LOG_LEVEL=warn`); Node 22.22.0.
  k6 is not installed, so the node runners are used.
- No `pnpm check`, `turbo run` or vitest ran in any worktree during a run (each run waited for
  `pgrep -f "turbo run lint typecheck test"`, `pnpm check` and `vitest` to find nothing).
- Each run: 60 s, closed loop (a client sends its next request when the last one answers), at 1, 5,
  10 and 20 clients, run back to back with 5 s between runs, so the start load average below includes
  the previous run's tail.
- Throwaway database `tatva_tc14load` (dropped afterwards, Valkey database 15 flushed): migrate (to
  0034), seed (001 to 026, settings 73), `seed-10k.sql`, `seed-10k-images.sql`, `seed-10k-search.sql`,
  `seed-studio-find.sql`, `seed-studio-detail.sql`, then the new `seed-tc14.sql`.
- Signed-in members: `--members 200` on every runner. `members.mjs` signs the 200 load members in
  through the OTP path the api e2e harness uses (`POST /auth/otp/request`, then `/auth/otp/verify` with
  the code the dev SMS sender issued), against a second API process on the same throwaway database
  whose log is piped into the runner; codes and tokens stay in the runner's memory and are never
  printed or written. Half of each runner's requests are a member's (the canvas runner: a third guest,
  a third member, a third member with `prefs=2`); 5% of member requests add a "Not for me" POST and
  DELETE pair (`hide_post`, `hide_delete`).

### Seeded counts (this run)

| Item | Count |
|---|---|
| Professionals, projects | 10,000 each |
| Eligible ideas (photos) | 34,944 |
| Published idea designs | 2,000 (10 active categories, 200 each) |
| Library designs passing `library_designs_eligible` | 500: 5 channels (tatva_editorial, licensed_provider, professional, manufacturer, creator_direct) by 3 kinds (editorial 34, product_photo 33, designer_concept 33 per channel); none ai_concept |
| Load members (homeowners) | 200 |
| `studio_hidden` rows | 9,980 (5,997 ideas, 3,983 designs; 50 drawn per member, a few drawn twice) |
| `user_interests` rows | 2,000 (5 materials and 5 colour families per member) plus 3 rooms and 3 styles each in `homeowner_profiles` |
| Board items | 1,996 (one board each, 10 saved design photos) |

### Assumptions, not measurements

| Value | Who set it |
|---|---|
| 500 library designs, all published, spread evenly over channels, kinds, categories and rooms | Placeholder for the founder (TC14-Q1) |
| 200 signed-in members, all homeowners | Placeholder for the founder (TC14-Q1) |
| 50 hides per member, 30 ideas and 20 designs, drawn at random from the whole eligible set | Placeholder for the founder (TC14-Q1) |
| Interests at the limits (3 rooms, 3 styles, 5 materials, 5 colour families) | Placeholder for the founder (TC14-Q1); the limits are `limits.interests` and MAX_PREFS |
| One board of 10 saved photos per member | Set here so the community saved check runs; placeholder for the founder |
| 20 clients as the target, closed loop, half the traffic signed in, 5% of member requests a hide pair | Placeholder for the founder (TC14-Q1); the 20-client budget is D-TC-06 |
| The 10k professionals, photos, designs and tags of the earlier seeds | MB-4, MB-5, TC-2, TC-4b, TC-5b as recorded above |

### Results (p50 / p95 in ms; 0 errors in every cell; local, Apple M1)

Start load average (1 minute) and requests per second per run: canvas 2.0, 5.8, 7.8, 14.2 (7, 16,
21, 21 rps); Ideas feed 15.0, 6.6, 6.2, 11.2 (7, 17, 21, 21); Ideas search 15.9, 6.5, 6.7, 10.1 (6,
15, 20, 20); Studio feed 11.9, 5.2, 7.3, 8.0 (60, 124, 138, 109); Studio find 11.6, 5.5, 5.3, 6.8 (22,
80, 110, 107); Studio detail 8.9, 3.6, 7.9, 22.5 (54, 102, 129, 127); library 15.9, 6.2, 6.8, 6.6 (33,
76, 70, 92). Every level was reached.

`GET /canvas/feed` (`canvas-feed-run.mjs`):

| Viewer and request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Guest, page 1 | 139 / 158 | 273 / 297 | 426 / 501 | 782 / 1,031 |
| Guest, page 3 | 143 / 155 | 281 / 321 | 440 / 507 | 807 / 1,039 |
| Guest, studio_category | 117 / 150 | 230 / 253 | 363 / 435 | 779 / 1,103 |
| Member (50 hides), page 1 | 168 / 191 | 348 / 382 | 553 / 635 | 960 / 1,193 |
| Member, page 3 | 172 / 192 | 357 / 399 | 557 / 652 | 992 / 1,337 |
| Member, studio_category | 120 / 155 | 241 / 272 | 375 / 448 | 911 / 1,134 |
| Member prefs=2, page 1 | 185 / 202 | 378 / 405 | 601 / 700 | 1,246 / 1,469 |
| Member prefs=2, page 3 | 186 / 195 | 381 / 410 | 616 / 718 | 1,232 / 1,464 |
| Member prefs=2, studio_category | 148 / 159 | 294 / 319 | 460 / 537 | 1,180 / 1,380 |
| `POST /ideas/:id/hide` | 59 / 66 | 113 / 122 | 178 / 221 | 447 / 795 |
| `DELETE /ideas/:id/hide` | 58 / 65 | 113 / 128 | 180 / 220 | 450 / 610 |

`GET /ideas` and detail (`ideas-run.mjs`):

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Page 1, guest / member | 136 / 141, 166 / 170 | 273 / 306, 339 / 382 | 434 / 512, 552 / 643 | 824 / 1,037, 1,074 / 1,319 |
| Page 5, guest / member | 140 / 142, 170 / 172 | 281 / 311, 348 / 379 | 449 / 548, 569 / 650 | 847 / 1,080, 1,088 / 1,324 |
| Room, guest / member | 118 / 127, 124 / 134 | 236 / 262, 248 / 280 | 381 / 462, 398 / 500 | 751 / 984, 945 / 1,199 |
| Detail, guest / member | 116 / 120, 120 / 131 | 233 / 265, 238 / 267 | 376 / 448, 381 / 467 | 611 / 873, 826 / 1,045 |
| Hide POST / DELETE | 57 / 59, 57 / 58 | 114 / 166, 114 / 121 | 183 / 209, 185 / 275 | 621 / 971, 645 / 868 |

`POST /ideas/search` and related (`ideas-search-run.mjs`):

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Chip-only, guest / member | 119 / 122, 126 / 137 | 240 / 269, 247 / 275 | 339 / 402, 359 / 426 | 776 / 1,160, 1,007 / 1,418 |
| Text, guest / member | 126 / 264, 132 / 274 | 258 / 530, 277 / 552 | 379 / 780, 400 / 793 | 869 / 1,366, 1,085 / 1,520 |
| Mixed, guest / member | 129 / 174, 134 / 178 | 254 / 357, 267 / 368 | 371 / 507, 387 / 515 | 829 / 1,129, 1,014 / 1,375 |
| Related, guest / member | 278 / 293, 294 / 319 | 580 / 641, 611 / 667 | 864 / 1,007, 901 / 1,063 | 996 / 1,255, 1,246 / 1,565 |

Studio (`studio-run.mjs`, `studio-find-run.mjs`, `studio-detail-run.mjs`), guest / member:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| `GET /studio/designs` page 1 | 14 / 16, 17 / 19 | 30 / 44, 39 / 56 | 56 / 84, 74 / 107 | 106 / 274, 147 / 380 |
| Page 2 | 13 / 15, 16 / 18 | 29 / 41, 37 / 52 | 56 / 81, 73 / 104 | 104 / 350, 144 / 346 |
| Category | 14 / 16, 17 / 20 | 31 / 47, 39 / 59 | 62 / 95, 78 / 115 | 133 / 368, 172 / 443 |
| Detail | 17 / 19, 21 / 24 | 41 / 57, 48 / 68 | 71 / 106, 85 / 118 | 143 / 347, 180 / 445 |
| Find chips | 41 / 73, 52 / 95 | 45 / 84, 70 / 111 | 72 / 118, 102 / 165 | 159 / 236, 211 / 312 |
| Find text | 33 / 111, 62 / 118 | 49 / 164, 89 / 175 | 77 / 259, 125 / 267 | 170 / 358, 244 / 405 |
| Find facet | 35 / 76, 57 / 98 | 51 / 73, 85 / 121 | 77 / 105, 118 / 173 | 176 / 226, 247 / 319 |
| Find people | 65 / 142, 74 / 146 | 76 / 160, 104 / 189 | 104 / 223, 145 / 277 | 153 / 298, 221 / 364 |
| `POST /studio/search` | 60 / 80, 61 / 101 | 70 / 120, 90 / 131 | 68 / 164, 100 / 183 | 160 / 238, 195 / 268 |
| Suggest | 2 / 2, 2 / 4 | 2 / 5, 3 / 8 | 4 / 10, 6 / 17 | 4 / 11, 29 / 63 |
| `GET /studio/feed?category=` | 24 / 45, 28 / 56 | 37 / 54, 44 / 70 | 60 / 83, 70 / 93 | 180 / 230, 218 / 275 |
| Attribution | 9 / 10, 10 / 12 | 22 / 38, 24 / 39 | 36 / 64, 41 / 68 | 96 / 148, 131 / 196 |
| Community (saved check for members) | 8 / 10, 10 / 12 | 20 / 32, 24 / 40 | 32 / 56, 40 / 71 | 62 / 104, 130 / 194 |
| Same-maker | 43 / 48, 26 / 31 | 105 / 154, 61 / 93 | 181 / 243, 97 / 143 | 246 / 354, 188 / 275 |
| Same-maker, busiest maker | 49 / 53, 33 / 39 | 119 / 171, 79 / 103 | 215 / 306, 126 / 182 | 282 / 383, 233 / 332 |
| Design hide POST / DELETE (detail run) | 14 / 19, 10 / 12 | 26 / 47, 24 / 39 | 40 / 64, 40 / 66 | 133 / 221, 134 / 232 |

Library designs (`library-run.mjs`), guest / member:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| `GET /studio/library-designs/:id` | 21 / 22, 25 / 27 | 45 / 51, 54 / 61 | 90 / 143, 103 / 160 | 194 / 236, 227 / 291 |
| Library attribution | 11 / 13, 12 / 14 | 23 / 26, 25 / 30 | 45 / 78, 48 / 95 | 83 / 119, 113 / 153 |
| `GET /studio/feed` (mixed) page 1 | 41 / 44, 58 / 62 | 85 / 95, 123 / 135 | 181 / 300, 259 / 392 | 236 / 302, 335 / 411 |
| `GET /studio/feed?category=` | 22 / 25, 27 / 30 | 47 / 55, 57 / 65 | 98 / 186, 120 / 207 | 200 / 257, 237 / 294 |
| `POST /studio/find` (library branch) | 42 / 45, 57 / 61 | 87 / 98, 121 / 136 | 185 / 300, 252 / 378 | 247 / 307, 333 / 399 |
| Library design hide POST / DELETE | 13 / 14, 13 / 14 | 27 / 32, 26 / 32 | 64 / 109, 59 / 108 | 138 / 181, 142 / 183 |

The first library 20-client run failed to start (the sign-in API from the 10-client run had not
released its port); `members.mjs` now waits for the sign-in API to exit, and the 20-client level was
run again on its own (start load average 6.6).

### Misses at 20 clients (budget p95 500 ms, D-TC-06) and their slowest plans

Every Studio, library and detail sub-route meets the budget at 20 clients, members included (worst:
`GET /studio/designs?category=` for members 443 ms, mixed feed for members 411 ms). The misses are
all on the Ideas order:

| Route | p95 at 20 (guest, member) | Misses from | Slowest plan |
|---|---|---|---|
| `GET /canvas/feed` (every viewer and request) | 1,031 to 1,469 | 10 clients for members (635 to 718), 20 for guests | `explain-canvas-feed.txt`: the `ideas` view's two windows over all 34,944 eligible photos before the page is cut: 148 ms guest, 180 ms with 50 hides, 200 ms with prefs=2; no sort spills (quicksort in memory, 5.5 MB) |
| `GET /ideas` page 1, page 5, room | 984 to 1,324 | 10 clients for members, 20 for guests | The same plan (`feedQuery` is shared) |
| `GET /ideas/:id` | 873, 1,045 | 20 | `detailQuery` reads the whole `ideas` view for one project (`explain-ideas.txt`, MB-4) |
| `POST`/`DELETE /ideas/:id/hide` | 610 to 971 | 20 | The visibility check `seedVisibleQuery` reads `ideas` (the windows) for one photo |
| `POST /ideas/search` chip, text, mixed | 1,129 to 1,520 | 5 clients for text (530), 10 for mixed, 20 for chip | `explain-search.txt` (MB-5): the windows plus the text match |
| `GET /ideas/:id/related` | 1,255, 1,565 | 5 clients (641) | `explain-search.txt`: the windows, evaluated for the seed row and the candidates |

`explain-canvas-feed.txt` holds the plans: `node infra/load/explain-canvas-feed.mjs <DATABASE_URL>`
compiles the shipped SQL from `apps/api/dist` with the service's `work_mem`.

## Track C hardening fixes without a migration (TC14.2, 6 November 2026)

Same machine, database and runners as TC14.1; the API restarted on the TC14.2 build. Each run waited
until no check ran in any worktree and the 1-minute load average was under 6 (a first re-run was
discarded: another worktree's vitest started during it and the load average reached 54).

Levers tried, in the order of D-TC-106, on every route over 500 ms p95 at 20 clients:

1. (a) An index from `COMMUNITY_DATABASE_SCHEMA.md` section 5: none applies. No plan shows a missing
   index; the cost is the windows of the `ideas` view (`explain-canvas-feed.txt`).
2. (b) Query shape (`explain-tc14-fixes.mjs`, plans in `explain-tc14-fixes.txt`; the row hash is the
   same before and after for every statement):
   - `detailQuery` (`GET /ideas/:id`): the windows now run over the project's eligible photos only and
     `pro_newest` is one indexed `max` over the professional's eligible photos, both the view's own
     definitions restricted to the partition they read. 134 ms to 1.9 ms for one statement.
   - `seedVisibleQuery` (the visibility check of "Not for me" on ideas, and of related): reads
     `ideas_eligible` by primary key; `ideas` has exactly its rows. 63 ms to 0.06 ms.
   - `relatedQuery`: the seed row from `ideas_eligible`, so the windows are evaluated once. 268 ms to
     245 ms; the candidates still need the windows over every photo.
   - The feed (`feedQuery`): no shape change keeps the answer. The order keys `is_main` and
     `pro_newest` are windows over every eligible photo whatever the filter, and the page is already
     cut before any join (D-MB4-08). Narrowing the sorted rows needs the view changed (a migration).
3. (c) `work_mem`: no sort spills at 8MB in any feed plan (quicksort in memory, at most 5.9 MB), so
   nothing to change.
4. (d) Counters to columns: none exist (Phase 8); skipped.

Re-timed (p50 / p95 ms, local, Apple M1, 60 s, 200 members; start load average 4.4 to 5.8):

| Route | 10 clients before, after | 20 clients before, after |
|---|---|---|
| `GET /ideas/:id`, guest | 376 / 448, 12 / 19 | 611 / 873, 215 / 316 |
| `GET /ideas/:id`, member | 381 / 467, 15 / 25 | 826 / 1,045, 313 / 448 |
| `POST /ideas/:id/hide` (Ideas run) | 183 / 209, 9 / 22 | 621 / 971, 309 / 441 |
| `DELETE /ideas/:id/hide` (Ideas run) | 185 / 275, 8 / 11 | 645 / 868, 273 / 373 |
| `POST`/`DELETE /ideas/:id/hide` (canvas run) | 178 / 221, 180 / 220 ; 9 / 14, 8 / 10 | 447 / 795, 450 / 610 ; 248 / 421, 210 / 402 |
| `POST`/`DELETE /ideas/:id/hide` (search run) | 167 / 207, 165 / 192 ; 9 / 21, 8 / 16 | 650 / 839, 632 / 903 ; 371 / 536, 374 / 511 |
| `GET /ideas/:id/related`, guest | 864 / 1,007, 616 / 787 | 996 / 1,255, 665 / 863 |
| `GET /ideas/:id/related`, member | 901 / 1,063, 664 / 1,150 | 1,246 / 1,565, 858 / 1,074 |
| `GET /ideas` page 1, guest | 434 / 512, 338 / 772 | 824 / 1,037, 609 / 768 |
| `GET /ideas` page 1, member | 552 / 643, 447 / 953 | 1,074 / 1,319, 785 / 1,007 |
| `GET /canvas/feed` page 1, guest | 426 / 501, 325 / 369 | 782 / 1,031, 630 / 970 |
| `GET /canvas/feed` page 1, member | 553 / 635, 429 / 496 | 960 / 1,193, 785 / 1,281 |
| `GET /canvas/feed` page 1, prefs=2 | 601 / 700, 466 / 520 | 1,246 / 1,469, 947 / 1,371 |
| `POST /ideas/search` text, guest | 379 / 780, 388 / 817 | 869 / 1,366, 755 / 1,165 |

The detail and the hide pair now cost under 2 ms in the database; what is left at 20 clients is
queueing behind the feed and search requests in the same closed-loop run (the hide pair is just over in
the search run, 536 ms, and within in the other two). The feed rows are not changed by any TC14.2 code;
their after column is the same query on a quieter machine. Write cost: none (no index, no column).
J-23 is triggered: `GET /canvas/feed` and `GET /ideas` page 1 are still over 500 ms p95 at 20 clients
after levers (b) and (c).

## J-23 feed order keys (TC14.3, 6 November 2026)

Same machine, database and runners; migration 0035 and seed 027 applied to `tatva_tc14load`,
`ideas.feed_order.enabled` turned on in that database only (staging and production stay off), the set
refreshed, the API restarted on the TC14.3 build. Each run waited for no check and a 1-minute load
average under 6 (start load average 1.7 to 6.0).

Plans: `explain-canvas-feed-j23.txt` (`explain-canvas-feed.mjs` adds the `feedOrderQuery` cases when the
build has them). One statement on the seed: page 1 guest 145 to 16 ms, member with 50 hides 178 to
1 ms, prefs=2 193 to 22 ms, studio_category 118 to 14 ms, page 3 151 to 12 ms; the sparsest filter
tried (room pooja) 84 ms. The page walks `ideas_feed_order_sort_idx` and reads each candidate's live
`ideas_eligible` row by primary key until it has 21.

`GET /canvas/feed` with the set on (p50 / p95 ms; requests per second 58, 140, 228, 244):

| Viewer and request | 1 | 5 | 10 | 20 | 20 before (TC14.1) |
|---|---|---|---|---|---|
| Guest, page 1 | 10 / 17 | 22 / 33 | 28 / 45 | 55 / 78 | 782 / 1,031 |
| Guest, page 3 | 10 / 17 | 22 / 35 | 28 / 45 | 55 / 76 | 807 / 1,039 |
| Guest, studio_category | 15 / 25 | 32 / 46 | 38 / 59 | 72 / 103 | 779 / 1,103 |
| Member (50 hides), page 1 | 16 / 26 | 35 / 50 | 42 / 64 | 77 / 107 | 960 / 1,193 |
| Member, page 3 | 17 / 26 | 36 / 53 | 43 / 64 | 78 / 109 | 992 / 1,337 |
| Member, studio_category | 18 / 29 | 38 / 56 | 46 / 72 | 88 / 121 | 911 / 1,134 |
| Member prefs=2, page 1 | 17 / 29 | 38 / 55 | 47 / 73 | 96 / 136 | 1,246 / 1,469 |
| Member prefs=2, page 3 | 18 / 31 | 38 / 56 | 47 / 73 | 96 / 132 | 1,232 / 1,464 |
| Member prefs=2, studio_category | 32 / 53 | 67 / 92 | 74 / 109 | 129 / 179 | 1,180 / 1,380 |
| Ideas hide POST / DELETE | 6 / 10, 5 / 9 | 11 / 19, 11 / 20 | 15 / 26, 15 / 25 | 36 / 56, 36 / 53 | 447 / 795, 450 / 610 |

`GET /ideas` with the set on (guest / member; requests per second 47, 140, 155, 158):

| Request | 1 | 5 | 10 | 20 | 20 before (TC14.1) |
|---|---|---|---|---|---|
| Page 1 | 8 / 12, 15 / 21 | 15 / 24, 26 / 38 | 31 / 53, 49 / 83 | 80 / 139, 117 / 188 | 824 / 1,037, 1,074 / 1,319 |
| Page 5 | 9 / 12, 15 / 20 | 14 / 22, 26 / 37 | 31 / 51, 50 / 79 | 80 / 138, 117 / 193 | 847 / 1,080, 1,088 / 1,324 |
| Room | 42 / 76, 53 / 104 | 75 / 141, 96 / 191 | 116 / 248, 150 / 334 | 169 / 328, 214 / 396 | 751 / 984, 945 / 1,199 |
| Detail | 6 / 9, 8 / 13 | 12 / 18, 14 / 22 | 21 / 36, 27 / 48 | 55 / 98, 79 / 135 | 611 / 873, 826 / 1,045 |

Met at 20 clients for every feed request, members included (worst 396 ms, a room filter for members).
Search and related do not read the set and still miss (backlog C-BL-05).

Write cost (D-TC-107): one `refresh_ideas_feed_order()` on 34,944 photos takes 776 to 800 ms with
nothing else running and 1,232 to 1,530 ms during a 20-client canvas run; three refreshes during that
60 s run left the feed at p95 92 ms (guest page 1), 126 ms (member page 1) and 201 ms (prefs=2,
studio_category). The set is 6.7 MB with its indexes. The publish path adds one settings read (cached)
and one debounced enqueue: 0.84 ms p50, 3.1 ms p95 over 200 enqueues, which left one delayed job.

## Final re-time after the TC14.2 to TC14.5 fixes (TC14.6, 6 November 2026)

Every route of TC14.1, again, on the branch with every TC-14 fix (`5bdf9a2` plus the TC14.6 label
fix; no TC14.4 to TC14.6 change touches a timed query). Local only, labelled local.

**Conditions.** Apple M1, 8 cores, 8 GB; PostgreSQL 16.14 (Homebrew); Node 22.22.0; Valkey on 6380,
database 15 (flushed afterwards); one API process on port 4010 (`APP_ENV=local`, `LOG_LEVEL=warn`, fresh
random keys in a throwaway environment file, deleted afterwards). Same recipe as TC14.1: throwaway
database `tatva_tc14load` (migrations 0001 to 0035, seeds 001 to 027, then `seed-10k.sql`,
`seed-10k-images.sql`, `seed-10k-search.sql`, `seed-studio-find.sql`, `seed-studio-detail.sql`,
`seed-tc14.sql`), dropped afterwards. 60 s closed loop at 1, 5, 10 and 20 clients, `--members 200` on every
runner. Before each run the driver waited until no `turbo run`, `pnpm check`, vitest, jest or Playwright
ran in any worktree and the 1-minute load average was under 6. Every level was reached; 0 errors in
every cell. `ideas.feed_order.enabled` off (today's default) for the first seven runner sets, then on
(after one `refresh_ideas_feed_order()` and a 65 s wait for the settings cache) for the canvas and Ideas
runners.

**Seeded counts (this run).** 10,000 professionals; 35,164 eligible ideas (the random seed differs
from TC14.1's 34,944); 2,000 published idea designs; 500 eligible library designs; 200 load members;
9,985 `studio_hidden` rows; 2,000 `user_interests` rows; 1,997 board items. Assumptions as TC14.1
("Assumptions, not measurements"), every count a placeholder for the founder (TC14-Q1).

**Start load average (1 minute) and requests per second, at 1, 5, 10, 20 clients.** canvas, set off
1.82, 4.38, 5.57, 5.73 (7, 13, 19, 20 rps); canvas, set on 4.58, 3.66, 5.17, 5.97 (66, 156, 184, 187);
Ideas, off 5.10, 3.60, 5.87, 4.84 (8, 18, 22, 23); Ideas, on 5.15, 4.18, 5.40, 5.34 (47, 105, 145, 208);
search 5.65, 3.65, 5.75, 5.67 (6, 16, 20, 20); Studio 5.22, 3.44, 5.54, 5.63 (63, 144, 162, 164); find
5.43, 3.30, 5.94, 5.16 (26, 64, 80, 79); detail 5.21, 3.36, 5.23, 5.14 (52, 108, 133, 135); library
5.58, 3.56, 5.00, 5.73 (32, 75, 89, 89).

### Results (p50 / p95 ms; local, Apple M1)

`GET /canvas/feed`, `ideas.feed_order` off / on:

| Viewer and request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Guest, page 1 | 134 / 140 ; 9 / 11 | 315 / 411 ; 20 / 25 | 465 / 577 ; 36 / 46 | 812 / 1,101 ; 74 / 96 |
| Guest, page 3 | 139 / 145 ; 9 / 11 | 328 / 450 ; 20 / 25 | 478 / 615 ; 36 / 47 | 847 / 1,115 ; 74 / 101 |
| Guest, studio_category | 113 / 123 ; 14 / 17 | 263 / 376 ; 30 / 37 | 396 / 487 ; 49 / 63 | 772 / 1,204 ; 97 / 122 |
| Member (50 hides), page 1 | 164 / 172 ; 16 / 18 | 395 / 576 ; 33 / 41 | 595 / 770 ; 55 / 70 | 1,020 / 1,258 ; 104 / 129 |
| Member, page 3 | 169 / 173 ; 16 / 18 | 407 / 580 ; 33 / 41 | 617 / 765 ; 54 / 69 | 1,051 / 1,273 ; 103 / 131 |
| Member, studio_category | 117 / 122 ; 17 / 19 | 276 / 348 ; 36 / 44 | 412 / 527 ; 60 / 75 | 1,009 / 1,175 ; 118 / 146 |
| Member prefs=2, page 1 | 180 / 188 ; 17 / 19 | 438 / 624 ; 36 / 45 | 652 / 826 ; 62 / 79 | 1,267 / 1,585 ; 129 / 162 |
| Member prefs=2, page 3 | 182 / 191 ; 17 / 19 | 432 / 642 ; 35 / 44 | 664 / 843 ; 61 / 76 | 1,279 / 1,674 ; 129 / 161 |
| Member prefs=2, studio_category | 144 / 149 ; 31 / 33 | 335 / 516 ; 64 / 77 | 501 / 597 ; 96 / 115 | 1,189 / 1,590 ; 174 / 210 |
| Ideas hide POST | 5 / 8 ; 5 / 6 | 12 / 17 ; 10 / 14 | 10 / 33 ; 20 / 29 | 250 / 472 ; 48 / 65 |
| Ideas hide DELETE | 5 / 8 ; 5 / 6 | 12 / 18 ; 10 / 14 | 9 / 29 ; 19 / 27 | 250 / 460 ; 48 / 64 |

`GET /ideas` and detail, guest / member, `ideas.feed_order` off:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Page 1 | 136 / 140, 166 / 170 | 280 / 303, 349 / 375 | 462 / 541, 590 / 727 | 812 / 1,056, 1,083 / 1,337 |
| Page 5 | 141 / 145, 169 / 175 | 287 / 303, 354 / 382 | 482 / 580, 603 / 704 | 811 / 1,101, 1,077 / 1,350 |
| Room | 118 / 128, 124 / 132 | 240 / 257, 254 / 282 | 402 / 479, 422 / 525 | 736 / 996, 924 / 1,129 |
| Detail | 7 / 9, 9 / 12 | 13 / 17, 16 / 22 | 13 / 30, 17 / 35 | 255 / 453, 446 / 537 |
| Hide POST / DELETE | 6 / 7, 5 / 5 | 9 / 12, 9 / 10 | 9 / 20, 9 / 27 | 371 / 550, 368 / 554 |

The same, `ideas.feed_order` on:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Page 1 | 9 / 10, 15 / 18 | 19 / 27, 34 / 45 | 32 / 50, 53 / 77 | 61 / 87, 88 / 120 |
| Page 5 | 9 / 10, 15 / 18 | 18 / 26, 33 / 44 | 32 / 51, 52 / 77 | 61 / 90, 89 / 122 |
| Room | 43 / 77, 56 / 107 | 100 / 196, 134 / 285 | 127 / 279, 174 / 369 | 135 / 231, 181 / 332 |
| Detail | 7 / 8, 8 / 10 | 15 / 21, 19 / 26 | 23 / 36, 30 / 48 | 43 / 63, 59 / 87 |
| Hide POST / DELETE | 5 / 7, 5 / 7 | 11 / 16, 10 / 16 | 20 / 31, 19 / 32 | 50 / 77, 54 / 75 |

`POST /ideas/search` and related (no set; guest / member):

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| Chip-only | 118 / 121, 125 / 139 | 246 / 273, 257 / 281 | 386 / 471, 407 / 477 | 812 / 1,173, 1,034 / 1,361 |
| Text | 138 / 263, 131 / 271 | 268 / 545, 288 / 555 | 420 / 822, 449 / 865 | 864 / 1,453, 1,136 / 1,647 |
| Mixed | 129 / 173, 132 / 178 | 267 / 372, 274 / 373 | 414 / 579, 424 / 599 | 862 / 1,279, 1,040 / 1,464 |
| Related | 190 / 205, 210 / 225 | 416 / 461, 453 / 526 | 673 / 802, 739 / 980 | 818 / 1,076, 1,103 / 1,361 |
| Hide POST / DELETE (member) | 6 / 7, 5 / 9 | 10 / 12, 9 / 20 | 9 / 18, 9 / 18 | 459 / 607, 422 / 709 |

Studio, guest / member:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| `GET /studio/designs` page 1 | 13 / 14, 16 / 18 | 28 / 34, 35 / 44 | 48 / 66, 62 / 86 | 89 / 115, 124 / 158 |
| Page 2 | 13 / 14, 16 / 18 | 28 / 35, 35 / 44 | 48 / 65, 63 / 84 | 89 / 114, 125 / 159 |
| Category | 13 / 16, 17 / 19 | 29 / 37, 37 / 46 | 53 / 73, 67 / 94 | 114 / 148, 149 / 187 |
| Detail | 17 / 19, 20 / 22 | 37 / 45, 46 / 55 | 62 / 84, 74 / 96 | 123 / 151, 155 / 191 |
| Design hide POST / DELETE (Studio run) | 11 / 13, 11 / 12 | 22 / 28, 23 / 28 | 42 / 64, 43 / 62 | 101 / 134, 101 / 130 |
| Find chips | 25 / 45, 37 / 58 | 59 / 102, 83 / 136 | 105 / 178, 148 / 242 | 219 / 332, 308 / 447 |
| Find text | 31 / 104, 39 / 109 | 62 / 216, 91 / 226 | 93 / 345, 181 / 378 | 233 / 478, 340 / 531 |
| Find facet | 29 / 33, 55 / 63 | 61 / 78, 106 / 141 | 99 / 136, 172 / 254 | 238 / 313, 348 / 450 |
| Find people | 53 / 116, 101 / 133 | 111 / 223, 136 / 246 | 143 / 319, 184 / 381 | 224 / 400, 299 / 497 |
| `POST /studio/search` | 23 / 68, 62 / 73 | 52 / 141, 51 / 152 | 96 / 243, 98 / 272 | 169 / 320, 262 / 409 |
| Suggest | 2 / 2, 2 / 4 | 3 / 5, 4 / 8 | 5 / 18, 8 / 27 | 7 / 18, 43 / 100 |
| `GET /studio/feed?category=` (find run) | 23 / 25, 27 / 30 | 48 / 64, 58 / 75 | 80 / 117, 96 / 139 | 252 / 333, 307 / 414 |
| Attribution | 9 / 11, 10 / 12 | 22 / 29, 24 / 33 | 33 / 58, 38 / 66 | 92 / 132, 125 / 179 |
| Community (saved check for members) | 9 / 10, 10 / 12 | 20 / 26, 24 / 32 | 30 / 52, 37 / 66 | 58 / 88, 124 / 179 |
| Same-maker | 44 / 50, 26 / 30 | 106 / 126, 62 / 79 | 182 / 242, 98 / 144 | 241 / 309, 184 / 248 |
| Same-maker, busiest maker | 51 / 59, 34 / 39 | 122 / 143, 80 / 94 | 217 / 260, 133 / 182 | 280 / 357, 223 / 280 |
| Design hide POST / DELETE (detail run) | 12 / 18, 11 / 12 | 25 / 32, 24 / 32 | 38 / 67, 38 / 64 | 125 / 171, 123 / 166 |

Library designs, guest / member:

| Request | 1 | 5 | 10 | 20 |
|---|---|---|---|---|
| `GET /studio/library-designs/:id` | 21 / 23, 25 / 28 | 45 / 54, 55 / 62 | 74 / 105, 85 / 126 | 195 / 252, 237 / 294 |
| Library attribution | 11 / 12, 12 / 14 | 23 / 28, 25 / 30 | 36 / 59, 41 / 67 | 84 / 117, 117 / 164 |
| `GET /studio/feed` (mixed) page 1 | 41 / 45, 57 / 61 | 86 / 100, 123 / 141 | 148 / 199, 218 / 275 | 243 / 314, 339 / 419 |
| `GET /studio/feed?category=` | 22 / 26, 27 / 30 | 47 / 55, 57 / 68 | 80 / 114, 94 / 131 | 203 / 248, 243 / 310 |
| `POST /studio/find` (library branch) | 42 / 45, 57 / 63 | 90 / 103, 123 / 137 | 154 / 205, 214 / 274 | 251 / 308, 346 / 428 |
| Library design hide POST / DELETE | 13 / 15, 13 / 14 | 27 / 38, 27 / 35 | 44 / 68, 48 / 70 | 144 / 195, 142 / 184 |

### Within budget and misses at 20 clients (budget p95 500 ms, D-TC-06)

Within budget at 20 clients, members included: every Studio route (feed, pages, category, detail,
search, suggest, attribution, community, same-maker), every library route, find chips, facet and
people, and, with `ideas.feed_order` on, the one feed (worst 210 ms, prefs=2 with a Studio category),
`GET /ideas` (worst 332 ms, room filter for members), Ideas detail (87 ms) and every hide pair (at most
77 ms).

| Route | p95 at 20 (guest, member) | Misses from | Slowest plan | Next lever |
|---|---|---|---|---|
| `GET /canvas/feed`, set off (today's default) | 1,101 to 1,674 | 5 clients for members (576 to 642), 10 for guests (577, 615; 487 with a Studio category) | `explain-canvas-feed.txt`: the `ideas` view's two windows over every eligible photo | Turn `ideas.feed_order` on (TC14-Q6, founder, with Phase 15); with it on the feed meets the budget at every level |
| `GET /ideas` page 1, page 5, room, set off | 996 to 1,350 | 10 clients for members (525 to 727) and for guests on pages 1 and 5 (541, 580) | The same plan | The same switch |
| `GET /ideas/:id` and the Ideas hide pair, set off, members | 537; 550, 554 (559 to 709 in the search run) | 20 | Under 2 ms in the database (TC14.2); queueing behind the feed and search requests in the same closed loop | The same switch (87 ms, 77 ms with it on); search: MB-11 |
| `POST /ideas/search` chip, text, mixed | 1,173 to 1,647 | 5 clients for text (545) | `explain-search.txt`: the windows plus the text match | MB-11 under D-MB5-10 (C-BL-05) |
| `GET /ideas/:id/related` | 1,076, 1,361 | 10 clients (802) | `explain-search.txt`: the windows for the candidates | MB-11 (C-BL-05) |
| `POST /studio/find` text, members | 531 (guest 478) | 20 | `explain-studio-find.txt`; no find code changed since TC14.1 (405 ms then): within the noise of a busier run, a miss all the same | Re-time on a quieter machine; if it holds, the find text plan (C-BL-08) |

## Staging load (TC14.8, 6 November 2026): not run

Not run: local only (TC14-Q5 default). The founder gave no go for a staging run (D-TC-118), so every
table above is local (Apple M1, throwaway databases) and none may be read as a staging figure.
Checked in TC14.9: the TC14.1 to TC14.6 sections name their conditions, seeded counts and the
"Assumptions, not measurements" placeholders (TC14-Q1). The TC-14 code is on `main` in `de92c82`.
