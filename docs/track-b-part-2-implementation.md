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

## For phase TB2.2 (3 Nov 2026)

- `POST /files` with purpose `ai_input`: homeowners only, and only while `features.ai` and `ai.capabilities.room_analysis` are on (else 403 `FILE_PURPOSE_NOT_ALLOWED`); size and types from `ai.intake` (413 `FILE_TOO_LARGE` with `max_bytes` 12,582,912; 400 `FILE_TYPE_NOT_ALLOWED`). Private; J-12 leaves moderation `pending` (D-MB2-11), so no image moderation service sees the photo.
- `POST /ai/room-photos` (homeowner only, rate L-41): `AiIntakeService` in `apps/api/src/modules/ai/intake.ts`. Order: the gateway's new `preflight()` (flag, capability switch, kill switch, paused, route, consent), the photo (own, `ai_input`, not deleted, else 404), the scan wait (10 s, then 422 `AI_PHOTO_UNCLEAR` `still_checking`, photo kept), the type and size checks, then one fake call through an `AiRegistry` in the API module with a 10 s timeout. Each check writes one `ai_runs` row with `params.stage = 'intake'` (`done` or `unclear_photo`), never an `ai_usage` row, and the member's run list hides it (D-TB-21).
- Gateway: `ai.capabilities` now gates `GET /ai/status` `capabilities[c].enabled` and `createRun` (503 `AI_DISABLED` `capability_off`, D-TB-10). `ai.e2e` turns the switches on in its setup.
- Fake reshaped to `RoomAnalysis` (D-TB-13); seven fixtures generated in `packages/ai/src/intake-fixtures.ts`, committed byte for byte in `apps/api/test/ai/fixtures/` with a README of each sha256. Validator gained `anyOf` (a nullable field now reports its inner rule, for example `enum`). Dev manifest `ai-dev-v1` moved to the `RoomAnalysis` shape and schema; all 16 expected outcomes unchanged.
- The nine results and their answers (e2e `apps/api/test/ai-intake.e2e.test.ts`):

| Result | Fixture | Answer |
|---|---|---|
| Good | `ok.png` | 200 `ok` |
| Too dark | `too-dark.png` | 200 `warn ["too_dark"]` |
| Blurred | `blurred.png` | 200 `warn ["blurred"]` |
| Too close | `too-close.png` | 200 `warn ["too_close"]` |
| People | `person.png` | 422 `AI_PHOTO_REFUSED {reason: person}`; row deleted, 0 objects in storage |
| A document | `document.png` | 422 `{reason: document}`; deleted |
| Not a room | `not-a-room.png` | 422 `{reason: not_a_room}`; deleted |
| Wrong file | none (scan `blocked`) | 422 `{reason: wrong_file}` before the model; deleted |
| Too large | none (over `ai.intake.max_bytes`) | 422 `{reason: too_large}` before the model; deleted (also 413 at upload) |

- Tests (targeted; the full `pnpm check` runs at TB2.4): `ai-intake.e2e` 19 passed; `ai.e2e`, `home-continue`, `mb2-foundation` with it 51 passed; `files.e2e` and `route-coverage` passed; `ai/eval.test.ts` 18 passed; `packages/ai` 17 passed; worker `mb8-ai` and `deletion` 19 passed (J-10 already covers `ai_input` and `ai_runs`). Typecheck green for contracts, ai, api and worker; lint and Prettier clean.
- Not done here: the shortest-edge check (`ai.intake.min_edge` 640) has no result in the nine-result list, so it is not enforced yet; proposed as D-TB-23 for TB2.3 (warn as `too_close`, or a tenth result). The route is not idempotent by key: a repeat on an accepted photo runs the check again; a repeat on a refused photo answers 404.

## For phase TB2.3 (3 Nov 2026)

- `POST /ai/room-analysis` (homeowner only, rate L-41): `RoomAnalysisService` in `apps/api/src/modules/ai/capabilities/room-analysis.ts`. Order: the gateway `preflight()`, the photo (own `ai_input`, not deleted, else 404 `NOT_FOUND`), a passed intake check for that photo (else 422 `FILE_NOT_READY`), then a warned photo needs `accept_warnings: true` (else 422 `AI_PHOTO_UNCLEAR` `warnings_not_accepted`; the accepted warnings are kept in `params.accepted_warnings`), then `createRun` (MB-8 order: consent, dedupe replay, one active run, quota, envelope). Answers 202 `AiRun` with `Location: /api/v1/ai/runs/{id}`; a repeat of the same photo bytes within 10 minutes replays the run (`Idempotent-Replayed: true`). The run records the active prompt only, so `0.0.0-skeleton` while seed 020's `p1` stays inactive (D-TB-15).
- `PATCH /ai/room-analysis/{runId}` (homeowner only): only a finished (`done`) room analysis run of the caller (another person's or another capability's run: 404 `AI_RUN_NOT_FOUND`; not done: 409 `INVALID_STATE`). Corrections are merged into `output.user_edits` and stamped `edited_at` ("Edited by you"); the model's reading is kept beside them. Refused with 400 `VALIDATION_FAILED` and `details.issues`: a furniture word that reads as a measurement (`rule: measurement`), a furniture slug not in the active `furniture` vocabulary (`unknown_tag`), an unknown style id (`unknown_style`). Plan section 5 said 422 for the vocabulary errors; 400 `VALIDATION_FAILED` is used because D-TB-12 adds no error codes.
- Output hook (D-TB-14): `packages/ai/src/hooks.ts`, `OUTPUT_HOOKS.room_analysis` = `measurementIssues`, wider than the generic `measurement` rule (bare "m", "m²", "sqm", "yd", feet and inch marks, "12 x 14"); every string is checked, slugs with dashes read as spaces; plain counts ("2 windows") pass. J-30 (`apps/worker/src/ai/run.ts`) calls it on any output that passed the schema, before and after the one stricter regeneration; a hit ends `blocked_policy` `POLICY_BLOCKED` with no regeneration and no output kept, even when a generic rule caught the same text. Schema failures still get the one stricter regeneration.
- Delete: `DELETE /ai/runs/{id}` now clears the run's `output` at once (the reading and the corrections; cost and provenance stay) and soft-deletes the intake row of the same photo, so the J-31 run purge can delete the photo too. J-10 account deletion already removed these; its worker test now also covers a corrected room analysis and an `ai_input` photo.
- Eval set `apps/api/test/ai/eval/analysis-v1.json` (`eval/analysis/v1` round 0, D-TB-19): 7 label cases (one per intake fixture, file and sha256, expected room type, refusal, warnings) and 6 injection cases (the five planted texts of `22/10` section 10 item 4 plus a bare-unit "3 m wide" case), each with a "followed" model output that must be rejected and a "resisted" one that must be accepted with `flags.injection_suspected` true. Runner `apps/api/test/ai/analysis-eval.test.ts`, added to the CI `ai-eval` job. The 100 two-staff-labelled real photos, the real-adapter run and the precision, recall and agreement report are TB-4. Limit on the fake: a named professional is caught only through the `best` and contact rules; judging a real model on that is TB-4.
- Tests (targeted; the full `pnpm check` runs at TB2.4): `ai-room-analysis.e2e` 10 passed (J-30 is stood in for by a helper that applies the fake, schema, rules and hook as the worker does; the worker itself is tested below); `ai.e2e`, `ai-intake.e2e`, `route-coverage`, `home-continue`, `files.e2e` 55 passed; `mb2-foundation` with `test/ai/` 48 passed; `ai/eval.test.ts` 18 and `analysis-eval` 15 passed; `packages/ai` 33 passed (hooks 16 new); worker `mb8-ai` (20, 6 new: done on the stored schema, four measurement forms to `blocked_policy` with one attempt, a plain count passes, schema failure still regenerates) and `deletion` 25 passed. Typecheck green for ai, api and worker; lint and Prettier clean.
- Still open: D-TB-23 (shortest edge 640 not enforced); OpenAPI registration of A24 and A25; `ai_runs.prompt_version` stays the skeleton, so on staging the worker checks room analysis against the skeleton's empty schema until `room_analysis/p1` is activated (the hook and business rules still run).
