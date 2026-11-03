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

## For phase TB2.1 (3 Nov 2026)

- Worktree `/Volumes/Crucial/Tatva/.wt-track-b` on branch `track-b/tb2-room-analysis` from `main` at `b2a99d2`.
- Contracts (`packages/contracts/src/ai.ts`): `AiCapabilitiesSetting`; A25 schemas `RoomPhotoCheckRequest`, `RoomPhotoCheck`, `CreateRoomAnalysis`, `PatchRoomAnalysis`, `RoomAnalysisEdits`; `RoomAnalysis` and its JSON schema `ROOM_ANALYSIS_JSON_SCHEMA`; one reason list `RoomPhotoRefusal` and `RoomPhotoWarning`; error details for the existing `AI_PHOTO_REFUSED` and `AI_PHOTO_UNCLEAR`. CHANGELOG under "Unreleased (track B, part 2)". New schemas only.
- OpenAPI: nothing to register yet. MB-8 never added the A24 AI routes to the OpenAPI document, so A24 and A25 are registered together when the A25 routes exist (TB2.2 and TB2.3). The drift test stays green.
- Seed `020_tb2_ai_capabilities.sql`: `ai.capabilities` all false; `p1` prompts for the four capabilities, all inactive, each stating the instruction hierarchy and the 68.13 "never says" list. Only `room_analysis/p1` has a schema (equal to the contract, checked by a test); the other three are `{}` until their contracts (TB-3, TB-5). No migration.
- Settings key `aiCapabilities` appended to `apps/api/src/modules/settings/keys.ts`.
- `promptVersion()` reads the active prompt only (D-TB-15). Test first: `apps/api/test/ai.e2e.test.ts` "prompt version" failed before the fix (recorded `p1`, expected `0.0.0-skeleton`) and passes after.
- `docs/ai/capability-specs.md`: four entries, 18 fields each, all PROPOSED; provider and model "pending OD-03", cost guard "pending OD-08". Pointer row added under AM-058 in `21-AI-MOODBOARD-PLAN/14_IMPLEMENTATION_BACKLOG.md`; `14/09` not edited.
- Tests run (targeted, not the full `pnpm check`, which runs once at the end of TB2.4): contracts 112 passed (new file 10); db migrator 85 passed (settings 61; four new seed 020 tests); api `ai.e2e` 18 passed. Typecheck green for contracts, db and api; lint and Prettier clean on changed files.
- Nothing switched on.
