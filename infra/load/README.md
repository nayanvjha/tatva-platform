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
