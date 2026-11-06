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
