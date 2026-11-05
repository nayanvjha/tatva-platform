# Track B Part 3 (TB-3): design brief, AI moodboard and sharing a brief, on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-3/`. Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB3-PLAN.md`. Decisions D-TB-23 to D-TB-37 in `docs/decision-log.md`, all REVIEW.

## For the planning prompt (5 Nov 2026)

- Ran `30-DIAGNOSIS-AND-TRACKS/03-TRACK-B-AI-PROMPT.md` with "next": TB-3 is the first Part in report 06 that can start without a founder decision. The Part folder `TRACK-B-PART-3/` holds the README, common context, facts and decisions, design sources and phase prompts TB3.0 to TB3.7.
- Numbers reserved in `RESERVATIONS.md`: migrations 0027 and 0029, seed 021; contracts at merge (0.43.0 if nothing else lands). The same edit recorded TC-2's contracts 0.42.0 as merged in `373a2ac`.

## For phase TB3.0 (5 Nov 2026)

- Plan written: `phases/TB3-PLAN.md`, all sixteen sections plus the questions.
- Found: an app that has not taken the TB-3 update fails the whole conversation, and its inbox row, on one message of an unknown kind (`apps/mobile/src/lib/api/client.ts:115-116`, strict `MessageList` and `LastMessage`). The app version header is the native version and does not change with an over-the-air update. D-TB-31 therefore adds a header `x-tatva-message-kinds` sent by updated bundles; other requests see a brief message as a plain text line.
- The migrator applies any unapplied file in order (`packages/db/src/migrator.ts:57-94`), so 0027 can land after 0028 on staging.
- D-TB-23 to D-TB-37 added to the decision log. No code changed.
- Questions: TB3-Q1 (staging with test answers, default yes), TB3-Q2 (no budget question, default yes), TB3-Q3 (existing conversations only, default yes).

## For phase TB3.1 (5 Nov 2026)

- Branch `track-b/tb3-brief-moodboard` in worktree `.wt-track-b`, from `main` at `1fb294e`.
- Contracts (`packages/contracts/src/ai.ts`, `conversations.ts`, `headers.ts`, `errors.ts`): `DesignBrief` and `DESIGN_BRIEF_JSON_SCHEMA` (no budget field), `DesignBriefSections`, `DesignBriefVersion`, `BriefTimeline` with its labels and "Not stated", `CreateDesignBrief` (refuses `budget_band`), `PatchDesignBrief` (the timeline cannot be edited); `Moodboard` and `MOODBOARD_JSON_SCHEMA` (no image field), `CreateMoodboard`, `SwapMoodboardItem`, `SaveMoodboardAsBoard`, `SavedMoodboardBoard`; `BriefCardPayload` (marked `type: 'brief'`), `BRIEF_FALLBACK_TEXT`; `MessageKind` gains `brief` and `ai_image`; `Message.card` is now board or brief card under the same key; `HEADER.messageKinds` and `EXTRA_MESSAGE_KINDS`; error `AI_BRIEF_LOCKED` 409. CHANGELOG under "Unreleased (track B, part 3)". New test file `ai-brief-moodboard.test.ts` (12 tests); contracts 124 tests green.
- Migrations `0027_ai_message_kinds.sql` (enum values) and `0029_ai_message_kinds_checks.sql` (`messages_card_ck` widened to board and brief, new `messages_brief_ck`; `ai_image` still takes no card). Migrator test: the applied list includes both; a new test refuses four malformed brief rows and an `ai_image` card and accepts a brief and a board card.
- Seed `021_tb3_brief_moodboard.sql`: UPDATEs `design_brief/p1` and `moodboard/p1` with system prompts (instruction hierarchy, never-says list, no budget wording), templates and the contract schemas, both inactive. Test: schemas equal the contracts, no "budget band" in the brief prompt. Settings count unchanged (61). db package 116 tests green.
- `packages/ai`: the fake's brief and moodboard outputs reshaped to the new contracts (slugs from seed 007). Hooks: `briefIssues` (measurement, any budget or money figure, the timeline equal to `params.expected_timeline`) and `moodboardIssues` (measurement, slugs inside `params.allowed_slugs`). Hooks now receive the run's params. New `OUTPUT_COPIES.design_brief`: J-30 copies the person's timeline answer into the output before the checks, so the timeline is never the model's (a stronger form of D-TB-24 than MB-9's equality check, which the hook still makes). ai package 42 tests green.

## For phase TB3.2 (5 Nov 2026)

- `apps/api/src/modules/ai/capabilities/design-brief.ts`: `create()` runs preflight `design_brief`, checks styles, an own done room reading and an own board (through `serialiseBoardContext`, which answers 404 for anyone else's board), writes the answers as the run's user text (PII stripped in `createRun`) and stores `room_type`, `timeline` and `expected_timeline` in params. `edit()` edits the latest version; a sent latest version needs `new_version: true` (else 409 `AI_BRIEF_LOCKED`) and becomes version n + 1 with `after_send`; a phone number, email, link or measurement in an edit is refused. Versions in `output.versions[]`.
- Routes `POST /ai/briefs` (202, `Location`, replay header) and `PATCH /ai/briefs/{runId}`, homeowner only, rate `ai.write`. `PatchDesignBrief` gained `new_version` (unreleased shape). `BRIEF_ROOM_LABEL` added for titles.
- Worker J-30: hooks receive the run's params; `OUTPUT_COPIES` is applied before the schema and hook checks.
- Tests: `apps/api/test/ai-brief.e2e.test.ts` (11: create and replay, timeline copied or "Not stated", budget leak blocked, budget_band and long answers refused with 400 VALIDATION_FAILED as this API answers validation, professional 403, switches off and kill switch 503, one active run 409, another person's board 404 and unknown reading 404, edits in place, lock 409 and new version after send, contact and measurement refused, another person's brief 404, deleted brief 404). Worker `mb8-ai.test.ts` gained three J-30 tests (timeline copied, budget blocked, moodboard slug blocked; 23 green). Eval `apps/api/test/ai/eval/brief-v1.json`, twelve scenarios (six clean, six planted from 22/10:232), run by `test/ai/brief-eval.test.ts` (19 checks green). Route coverage lists the two routes.
- Note: the MB-9 matrix says 422 for validation; this API's `VALIDATION_FAILED` is 400 everywhere, so the tests follow the API.
