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

## For phase TB2.4 (4 Nov 2026)

Screens in `apps/mobile` (EAS Update to runtime 0.3.0, no native change): `components/ai/RoomStartCard.tsx` (AI-01 card), `components/ai/RoomPhoto.tsx` (AI-02, route `app/ai/room-photo.tsx`), `components/ai/RoomReading.tsx` (AI-03, route `app/ai/room/[id].tsx`), copy in `components/ai/room-copy.ts` word for word from the sheet, the AI-path picker in `lib/room-photo.ts`, and the A25 calls in `lib/ai.ts` (`checkRoomPhoto`, `readRoom`, `correctRoom`, `removeFile`, `fileGone`). Screen ids AI-02 and AI-03 appended to `lib/screen-ids.ts`. No new analytics events. Tests: `src/lib/room-analysis-screens.test.tsx`, 45 tests, one or more per built frame.

Frames built:
- AI-01 card: shows only while `GET /ai/status` says `room_analysis` is enabled (homeowner, not suspended); offline says "Needs a connection"; paused says "Paused for now" (both disabled, in words); before consent the card reopens the consent sheet. The hub's existing states (first time, consent, consent declined, loading, offline, service paused) are unchanged.
- AI-02: Empty; First time, consent; Camera pre-prompt; Help sheet; Check results good, too dark, blurred, too close (with "Use it anyway"), people, a document, not a room (photo off the screen, "This photo wasn't kept."), wrong file and too large (checked on the phone, nothing sent); Uploading (stages, real progress); Stop uploading (Back asks, the safe action first; Stop deletes the half-made file); Reading; Long reading (after 20 s, with Leave); Upload failed (where it stopped); Reading failed; Offline queued; Back online (toast, upload starts); Camera denied; Photos denied; Both denied; Portrait photo (letterboxed, caption).
- Consent before permission is proven: no `expo-image-picker` function is called before "Agree and continue", and the first permission call comes after the consent request (test "consent comes before any permission").
- AI-03: Default (one AITag, the no-sizes line, no model notes shown); Test answer label; Loading; Unclear photo (room question, Redesign waits); Partial; Edited by you; removal with 4 s Undo then save; Room sheet; Overflow (different photo, delete with a danger dialog); Reading failed; Manual room entry (no AITag, "Added by you"); Blocked by policy (no retry with the same photo); Offline cached (last copy, edits wait and save when back); Long list (eight, then "Show n more"); Photo deleted; 360 width (labels stack, chips keep 44). A test checks that no rendered text on AI-03 matches a number with a unit.
- `apps/mobile/.maestro/ai-room-analysis.yaml` written for the journey (consent, pick, check, read, correct), never run on the laptop.
- Backlog row B-BL-02 in `30-DIAGNOSIS-AND-TRACKS/backlog/TRACK-B.md`: camera overlay frame and permission wording for the next native build (F-11, D-TB-18).

Frames skipped, and why:
- AI-01 Limit reached, Limit sheet, How limits work (OD-08). AI-01 hero, Returning rail, Error in the rail, Scrolled toast and Guest: the hub redesign with the design rail is not in this Part's list; the hub keeps its MB-8 shell plus the new card.
- AI-02 Camera with overlay (D-TB-18) and Limit reached (OD-08).
- AI-03 rows "Shop similar materials" (no shop route in the app) and "Build a brief from this room" (TB-3); "About this reading" in the overflow (provider name waits for counsel and OD-03); palette "Add a colour" and "Choose a style" (no colour or style picker yet; palette and style are read only); the room sheet's "Other room" text field (`PatchRoomAnalysis` has no field for a name). H-31 and S-02 hand-offs: "Find professionals" opens the professionals results without the PROPOSED category mapping.

Decisions recorded here (REVIEW):
- D-TB-25 (PROPOSED copy and timings): the start card's second line reads "We read the room and show you what we can see." because the sheet's line promises concepts (redesign is TB-3); "Redesign this room" stays disabled with "Room designs are not switched on yet." while `room_redesign` is off; "Long reading" after 20 s (the sheet's {n}); "Test answer" is the neutral `Tag` beside the AITag on the AI-03 heading; the queued reason line is written for any person, not the sheet's sample name.
- D-TB-26: "too dark" and "blurred" are not judged on the phone in this Part. Reading pixels needs a native module, so they come from the server check (the fake returns them for its fixtures; a real model returns them in TB-4). Wrong file and too large are checked on the phone first and again on the server.
- Manual room entry after a failed reading is kept on the screen only: a failed run cannot take corrections (`PATCH` needs a finished run).

Known limits: "Try again" after a failed reading sends the same photo again, and the gateway's 10-minute dedupe replays the failed run, so a retry within 10 minutes shows the same failure (follow-up for the gateway: dedupe should skip failed runs).

Checks, on the branch rebased onto `main` at `06c1e22` (5 Nov 2026). `pnpm format:check`, lint and typecheck green in every package. Tests, branch against `main` before TB-2 (the counts the prompt gives):

| Package | Main | Branch | Change |
|---|---|---|---|
| api | 918 | 964 | +46 |
| web | 263 | 263 | 0 |
| worker | 104 | 110 | +6 |
| core | 208 | 208 | 0 |
| contracts | 102 | 112 | +10 |
| db | 103 | 107 | +4 |
| ai | 12 | 33 | +21 |
| design | 31 | 31 | 0 |
| storage | 6 | 6 | 0 |
| tokens | 4 | 4 | 0 |
| mobile | 1,803 | 1,853 | +50 (45 TB2.4 screen tests, 5 from main's crash fix `94c2014` and `06c1e22`) |
| scripts | 22 | 22 | 0 |

How the check ran: four full runs on 4 and 5 Nov overlapped with Track C's own `pnpm check` and a website build on an 8 GB machine, and only mobile failed, each time on 20 s test timeouts or a 1 s wait in suites this Part does not touch (A3 boards, M-02 composer, P-05 and P-13 portfolio, P-02 onboarding). Each of those suites passed when run alone (71, 110 and 33 tests). The final run on the rebased branch: every package green except one mobile wait in `pro-onboarding.test.tsx` (1,852 of 1,853), which passed alone (33 of 33); turbo stopped before api, so api lint, typecheck and test (964) and `pnpm test:scripts` (22) ran straight after, both green.

## For phase TB2.5 (5 Nov 2026)

- **Rebase and version:** `track-b/tb2-room-analysis` rebased onto `main` at `06c1e22` with no conflict. TC-2 had not merged, so TB-2 takes contracts 0.41.0 (`b51e513` on the branch). The CHANGELOG entry moved under 0.41.0, with the TB2.3 routes added and the OpenAPI line corrected: the AI routes are still not in the OpenAPI document (B-BL-03). OpenAPI regenerated with no change. Settings count unchanged by the rebase (main added no settings). `RESERVATIONS.md`: seed 020 and contracts 0.41.0 MERGED; migration 0027 stays released.
- **Check:** see "For phase TB2.4" for the counts. The rebased branch was green.
- **Merge:** `786c268` (`--no-ff`, from the main checkout on `main`), pushed with `main`'s two earlier crash-fix commits (`94c2014`, `06c1e22`, already on the phones by EAS update `fbb4e7fb`).
- **Staging switch (D-TB-17, plan T17):** `b6e069e`. `STAGING_FEATURES` now accepts `features.ai` and `ai.capabilities.<cap>` for room_analysis, design_brief, room_redesign and moodboard (that key of `ai.capabilities` becomes true, with an audit row), and refuses both unless every `ai.routes` entry, primary and fallback, is `fake` and `ai.providers` enables nothing else. Tests in `sample-content.test.ts`: a real primary, a real fallback and a real provider each fail the deploy with nothing changed; the fake-only list switches on once. db package 108 tests, green. `docs/deploy.md` updated.
- **CI:** run 42020537277 on `b6e069e` green (lint, typecheck, test, build; web smoke; AI evaluation; secret scan; workflows); images run 42020537211 green. The run on `786c268` was cancelled by the newer push, which covers it.
- **Staging:** seen from outside only: `/healthz` 200 and `POST /api/v1/ai/room-photos` answers 401 instead of 404 three minutes after CI, so the api serves the merge. `GET /app/flags` reads `"ai":false`. The Railway CLI answers "Unauthorized" on this machine, so the five service statuses, the seed 020 log line, the smoke and the switch-on wait for the founder's `railway login`.
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `b6e069e`: update group `f55a7182-46a9-4740-9d48-19a2f4b19d46`.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TB2.md`, 16 steps (R-001 to R-016), and the tracker page "Tatva room analysis walk", https://claude.ai/artifact/9NU1PchPo1uJT83EtmQa4A (db, user, assets), which passed the probe mark round trip (written, listed, deleted). Found while writing it: the phone re-encodes every photo as JPEG, so the seven intake fixtures never reach the fake with their own sha256 and every phone photo reads "Good". The three warnings and three refusals are proven by e2e and jest only (B-BL-04).
- **Railway, after the founder signed in (5 Nov, 16:4x UTC):** the Railway CLI is now on the laxminarayanjaiho account that owns project tatva (the old jhavatsak217 login had expired). api, worker, web, edge and edge-admin all SUCCESS on `97d07e6` (main, which carries `786c268` and `b6e069e`). The api pre-deploy log shows `seeded: ... 020_tb2_ai_capabilities.sql` and `applied: none`.
- **Smoke, switch off** (test number 9000000004, through the app's own sign-up: privacy and terms consent, name, homeowner role; code and token never printed): `GET /ai/status` 200 with `enabled:false` and `room_analysis.enabled:false`; `POST /ai/room-photos` 503 `AI_DISABLED`; sign out 204.
- **Switch on (TB2-Q1, default yes):** staging api `STAGING_FEATURES` gained `features.ai,ai.capabilities.room_analysis`. The redeploy passed the fake-only check and logged `staging features on: features.ai, ai.capabilities.room_analysis`. `/ai/status` then reads `enabled:true`, `room_analysis.enabled:true`, the other three capabilities still off.
- **Smoke, switch on** (test number 9000000005): before AI consent, `POST /ai/room-photos` 403 `AI_CONSENT_REQUIRED`; AI consent 201; `ok.png` upload, `POST /ai/room-photos` 200 `ok`; `POST /ai/room-analysis` 202 queued; the run read `done` with room `living`; `PATCH /ai/room-analysis/{id}` `{room_type: study}` 200 with `user_edits`; `DELETE /ai/runs/{id}` 204, then 404; `person.png` 422 `AI_PHOTO_REFUSED` reason `person`, and `GET /files/{id}` 404 (the photo was deleted); sign out 204. Test numbers 9000000004 and 9000000005 are now homeowners named "Smoke Test" on staging.
- **Done:** main and staging carry TB-2, CI green, smoke passed, update `f55a7182` and the walk link recorded. Next: the founder's walk (WALK-TB2), then TB2.6.

## For phase TB2.6 (5 Nov 2026)

- **Status documents:** `docs/development-phases.md` row "Room analysis on the fake adapter (Track B, TB-2)"; `TATVA-DOCS/17-BUILD-ROADMAP/05-STATUS-AND-SEQUENCE.md` TB-2 row (merge `786c268`, update `f55a7182`, ready for founder walk); `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/06-TRACK-B-AI.md` B10 moved to "Works (fake), on for staging only", TB-2 marked done with what TB-3 inherits (capability pattern, batch A25, `OUTPUT_HOOKS`, `user_edits`, the test-answer tag).
- **Reservations:** already set in TB2.5 (seed 020 and contracts 0.41.0 MERGED, migration 0027 RELEASED). TC-2 merged after TB-2 (`373a2ac`) and took contracts 0.42.0.
- **Worktree:** `.wt-track-b` was clean at `31403c2` and is removed; the branch `track-b/tb2-room-analysis` is kept.
- **Open for the founder:** the walk (WALK-TB2); TB2-Q1 (test AI on staging, built yes), TB2-Q2 (build on the fake before MVP-D-003, built yes), TB2-Q3 (refuse photos with people, built refuse). Next Track B Part: TB-3 (design brief, AI moodboard, save and share, on the fake) or TB-7 (living room and bench in the app).
