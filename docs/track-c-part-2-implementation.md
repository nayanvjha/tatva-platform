# Track C Part 2 (TC-2): one feed, curation console and Studio search

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-2/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC2-PLAN.md` |
| Branch | `track-c/tc2-one-feed` in `/Volumes/Crucial/Tatva/.wt-track-c` (created in TC2.1) |
| Numbers | Migration `0028`; seed `021` released; contracts at merge (0.41.0 or 0.42.0) |
| Decisions | D-TC-09 to D-TC-21 |

## For phase TC2.0 (3 Nov 2026)

- Plan only; no application code. Read `main` at `c3be80f` (no commits since the Phase 0 re-audit).
- Plan written: `phases/TC2-PLAN.md` (16 sections, tasks T01 to T17, walk outline TC2-01 to TC2-18).
- Decisions D-TC-09 to D-TC-21 added. D-TC-12 changed from the 02 draft: a photo-id filter cannot pass the `ideas` view's window functions, so the plan splits the view (D-TC-21, `ideas_eligible`) instead of over-fetching on it.
- Local check of the speed fix in the `tatva_load` database (34,935 eligible ideas, 2,000 synthetic designs, one transaction, rolled back; single client, median of 5 runs; not the 20-client p95): today's Studio page 179 ms; with the split view 3.4 ms; with a category and a room filter 59 ms. The split view returned the same 34,935 ideas as the old view.
- Seed 021 released (no new setting needed); migration 0028 kept.
- New backlog row C-BL-02: the one feed inherits the Ideas feed's speed at 20 clients.
- Open: TC2-Q1 (one feed), TC2-Q2 (founder's staff sign-in for console walk steps), TC2-Q3 (category names), and keeping the new "Message {maker}" action on ST-02.
