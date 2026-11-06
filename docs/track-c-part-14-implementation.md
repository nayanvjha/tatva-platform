# Track C Part 14 (TC-14): measure, harden and regression-test what is built

Prompt: community run order step 27 (`29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/prompts/PHASE-14-PERFORMANCE-SECURITY-TESTING.md`), plan first. Part folder `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-14/`; plan `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC14-PLAN.md`. Decisions D-TC-101 to D-TC-121 in `docs/decision-log.md` (REVIEW).

## For phase TC14.0 (6 Nov 2026, planning only)

**State:** planning only. No code changed, no checks or load runs, nothing committed, pushed or deployed. Read on `main` at `eecf713` after `git pull --ff-only`; no branch switched.

**Scope:** only what is on main: TC-1, TC-2, community Phase 1, TC-3, TC-4b, TC-5b, TC-6a. Steps 16 to 26 were skipped at founder gates, so comments, profiles, following feed, posts, handles, muted authors, counts, link previews, For you, AI actions, the full console, the Phase 13 library and member export are "not applicable yet" (D-TC-102; table in the Part README).

**Numbers (RESERVATIONS.md, RESERVED 6 Nov 2026):** migration `0035_ideas_feed_order.sql` and seed `027_feed_order_settings.sql`, for J-23 only; released in TC14.9 if TC14.2 brings the one feed within budget. No contracts change expected.

**Facts that drive the plan:**
- `GET /canvas/feed` was never timed itself; backlog C-BL-02 quotes the Ideas feed's 820 ms p95 at 20 clients (`infra/load/README.md` MB-4, TC2.1).
- TC-6a's hide and interest predicates were never timed (this repo's `track-c-part-6a-implementation.md:51`).
- No load seed holds library designs or signed-in members.
- The migrator runs one transaction per file, so `CREATE INDEX CONCURRENTLY` is refused (`0017_ideas.sql:62`).
- Every route has a rate bucket through the global guard; buckets fail open on a Valkey error except OTP (`rate-limit.service.ts:50-67`).
- No Track C code fetches a member URL (`library-import.ts` uses `FixtureProvider` only).
- Board names, notes and labels are not screened server-side; the description is (`boards.service.ts:409`).
- No whole-database deletion diff, rate-limit coverage test, Track C uniform-404 sweep, console header or focus spec, or app accessibility sweep exists.

**Phases and sizes (estimates):** TC14.1 load seed, runners and baseline (1 day); TC14.2 fixes without a migration and the J-23 decision (0.5); TC14.3 J-23 if triggered (1.5, else 0); TC14.4 security review and tests (1.25); TC14.5 accessibility (0.75); TC14.6 regression suites, re-timing, full check (1); TC14.7 merge, deploy, update, walk (0.5, founder go-ahead); TC14.8 staging load (gated, default not run); TC14.9 records (0.25). Total 5.75 days without J-23, 7.25 with it.

**Founder questions (defaults):** TC14-Q1 load assumptions (placeholders); Q2 rate limits fail open (accepted, awaiting initials); Q3 no ClamAV, no CDN (accepted, awaiting initials); Q4 board text screening (finding only); Q5 staging load (no); Q6 J-23 staleness (300 s, PROPOSED); Q7 `audit_log` IP and user agent (accepted, awaiting initials).

**Next:** TC14.1 in a fresh session.

## For phase TC14.1 (6 Nov 2026, load seed, runners and baseline)

**Branch:** `track-c/tc14-perf-security`, cut from main `3835ffa` (no upstream). The phase files name `track-c/tc14-hardening`; the coordinator cut this name instead.

**Built (load tooling only, local):**
- `infra/load/seed-tc14.sql`: 500 synthetic published library designs (5 accepted channels by 3 content kinds, no `ai_concept`, holder-owned clean files with display, thumb, w400, w800 and a private original, `features.licensed_content` on in the throwaway database only); 200 homeowner load members with 50 `studio_hidden` rows each (30 ideas, 20 designs, at random), interests on every axis at the limits and one board of 10 saved design photos; every Track C switch and bucket opened, the OTP limits included.
- `infra/load/members.mjs`: signs the members in through the OTP path the api e2e harness uses, against a second API process whose log is piped into the runner; codes and tokens stay in memory. Shared recorder and the 5% hide pair.
- `infra/load/canvas-feed-run.mjs` (guest, member with hides, member `prefs=2`; page 1, page 3 by cursor, `studio_category`) and `infra/load/library-run.mjs` (library detail, library attribution, mixed Studio feed and its category page, the library branch of find).
- `--members N` on `ideas-run`, `ideas-search-run`, `studio-run`, `studio-find-run` (which also gains `POST /studio/search` when members are on) and `studio-detail-run`: half the requests signed in, kinds ending `_member`, requests per second added.
- `infra/load/explain-canvas-feed.mjs` and `explain-canvas-feed.txt`.

**Baseline:** in `infra/load/README.md`, "Track C hardening baseline (TC14.1)": conditions (Apple M1, 8 cores, 8 GB, PostgreSQL 16.14, one API process, 60 s per level, start load averages), seeded counts, "Assumptions, not measurements" (every count a placeholder for the founder, TC14-Q1), and p50 and p95 for every D-TC-105 route at 1, 5, 10 and 20 clients, guests and members. Every level was reached; 0 errors in every cell.

**Result:** every Studio, search, find, suggest, detail sub-route and library read meets 500 ms p95 at 20 clients, members included (worst 443 ms). Everything that reads the `ideas` order misses at 20 clients: the one feed (1,031 to 1,469 ms), `GET /ideas` (984 to 1,324), Ideas detail (873, 1,045), the Ideas hide pair (610 to 971), Ideas search (1,129 to 1,520) and related (1,255, 1,565). Members miss the feed from 10 clients. The slowest plan is the `ideas` view's two windows over all 34,944 eligible photos (148 ms guest, 180 ms with 50 hides, 200 ms with `prefs=2`; no sort spills).

**Checks:** `pnpm format:check` on the new files; the runners were smoke-run at 2 clients first. No unit or e2e test touched in this phase (load tooling only, not in CI).

**Data:** throwaway database `tatva_tc14load` only; kept for TC14.2 and TC14.3 and dropped at the end of the session with Valkey database 15 flushed. The `tatva` dev data, staging and production were not touched.
