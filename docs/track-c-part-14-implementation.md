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
