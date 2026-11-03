# Track B Part 2 (TB-2): room analysis on the fake adapter

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-2/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB2-PLAN.md` |
| Branch | `track-b/tb2-room-analysis` in `/Volumes/Crucial/Tatva/.wt-track-b` (created in TB2.1) |
| Numbers | Seed `020`; migration `0027` released; contracts at merge (0.41.0 or 0.42.0) |
| Decisions | D-TB-08 to D-TB-22 |

## For phase TB2.0 (3 Nov 2026)

- Plan only; no application code. Read `main` at `6a26449` (one docs-only commit since `c3be80f`, TC2.0).
- Plan written: `phases/TB2-PLAN.md` (16 sections, tasks T01 to T18, walk outline TB2-01 to TB2-16).
- Decisions D-TB-08 to D-TB-20 added as `02-FACTS-DECISIONS-AND-DEFAULTS.md` states them, with these adjustments: D-TB-13 narrows `RoomAnalysis.refusal` to person, document, not_a_room and adds a `warnings` array (one reason list, F-13); D-TB-17 uses `GET /ai/status` `data_processing_regions = ["local"]` as the "Test answer" signal, because `AiRun` has no provider field and `AiStatus` is strict; D-TB-20 releases migration 0027.
- New decisions found in planning: D-TB-21 (intake check recorded as an `ai_runs` row with `params.stage = 'intake'`, never a use) and D-TB-22 (scan wait over 10 s answers `AI_PHOTO_UNCLEAR` `still_checking`, one app retry).
- Migration question settled: no migration. Analysis in `ai_runs.output`, corrections in `ai_runs.output.user_edits`, photos as `ai_input` files; every enum value exists (`0020_ai_platform.sql`); J-10 already deletes photos and runs (`apps/worker/src/jobs/deletion.ts:208-209`).
- Path drift from `01-COMMON-CONTEXT.md`: app screens are in `apps/mobile/src/app/ai/`; the AI homeowner sheet is at `DESIGN/02-DESIGN-SHEETS/dist/tatva-ai-homeowner.html`.
- `docs/phase-mb-8-implementation.md` line 3 corrected (MB-8 is on `main` since `53b38aa`).
- Open: TB2-Q1 (staging walk with test answers), TB2-Q2 (build on the fake before MVP-D-003), TB2-Q3 (refuse photos with people; the founder answered "I don't know" to the matching KB question CQ-9, so the refuse default stands).
