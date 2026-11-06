# Track B Part 9 (TB-9): orchestrator and conversational brief on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-9/`. Plan: `phases/TB9-PLAN.md`. Decisions D-TB-68 to D-TB-83, all REVIEW.

## For the planning prompt and TB9.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": after TB-8, TB-9 is the next Part that can start (fake adapter only; a real model needs F-6, F-9 and X-4). Part folder `TRACK-B-PART-9/` with TB9.0 to TB9.5.
- Found on `main` at `f8a97ed`: `design_assistant` is in no capability list; the fake adapter refuses provider tools; the TB-3 brief is a one-shot form not read by the design engine; adapt ranks by DNA only; there is no AI chat or turn store.
- Settled: a `design_assistant` capability through the existing gateway, turns run inline in the API with the tool loop in code (8 calls, 2 retries), a `design_assistant_sessions` list, a typed step with no coordinate or size field (AC-05), number and phrase guards, brief weights in adapt, clashes checked before layouts, an eval set of at least 20 briefs with its pass bar written now. Reserved migration 0036 and seed 028. No code changed.

## For phase TB9.1 (6 Nov 2026)

Branch `track-b/tb9-assistant` in `.wt-track-b`. Code commit `8a8664e`. No migration, no route, no app screen. Fake adapter only; no provider, key or SDK.

- Contracts, new `packages/contracts/src/assistant.ts` (exported from the index): `BriefWeights`, `BRIEF_WEIGHT_KEYS`, `DEFAULT_BRIEF_WEIGHTS`, `BedSize`, `BriefWants`, `ToldLengthAbout`, `LengthArg`, `ToldLength`, `AssistantBrief`, `ToldLengthPatch`, `BriefPatch`, `AssistantIntent`, `AssistantAsk`, `AssistantStep`, `AssistantNumber`, `BriefConflictKind`, `BriefConflict`, `AssistantToolName`, `AssistantToolCall`, `AssistantState`, `AssistantBlockReason`, `AssistantTurn`, `ASSISTANT_MAX_TURNS`, `AssistantSession`, `AssistantTurnRequest`, `AssistantTurnResult`, `AssistantLayoutsRequest`, `AssistantLayoutsResult`. All strict.
- Contracts, `ai.ts`: `AiCapability` gains `design_assistant`; `AiCapabilitiesSetting` gains an optional `design_assistant` key (missing reads as off); `AdminAiSettings.paused_capabilities` max 7 to 8. `AiCapabilityLive` and `AiStatus` unchanged. CHANGELOG "Unreleased (track B, part 9)".
- Engine, `packages/design/src/brief.ts`: `emptyBrief`, `readLengthArg`, `applyBriefPatch`, `briefNumbers`, `bedForSize`, `BED_SIZE_MIN_WIDTH_MM`, `freeRuns`, `checkBriefConflicts`, `conflictNumbers`, `weightsScore`.
- Engine, `packages/design/src/tools.ts`: `ASSISTANT_TOOLS`, `ToolContext`, `ToolOutput`, `getProjectState`, `updateBrief`, `askUser`, `checkConflicts`, `proposeLayouts`, `proposeBench`, `validateTool`, `computeQuantities`, `layoutScores`, `runTool`.
- Engine, `packages/design/src/guard.ts`: `ASSISTANT_FALLBACK_REPLY`, `readNumbers`, `numberGuard`, `BLOCKED_PHRASES`, `phraseGuard`, `guardReply`.
- `adapt.ts`: `AdaptOptions` gains optional `weights` and `people`; with weights the candidates are stably sorted by `weightsScore`; without them the code path and the result are unchanged.
- Minimal edits for the new enum value in records keyed by `AiCapability`: `apps/web/src/lib/ai-model.ts` `CAPABILITY_LABEL`, `apps/mobile/src/components/ai/copy.ts` `CAPABILITY_NAME`, `apps/worker/src/ai/settings.ts` `DEFAULT_TIMEOUT_MS`.

Deviations and readings:
- There is no `told` measurement source; a told length is stored as `typed_by_user` with state `estimated` (the contract refuses anything else).
- Conflict kinds built: bed too wide (BED-01), desk plus wardrobe beyond the clear wall runs (GEO-01), must-keep in the door swing or doorway (OPN-01), must-keep in front of a window above its sill (OPN-02), TV with no switch board on a v2 room (SRV-01). "Two wants on one wall" from D-TB-77 is not built: wants are not tied to walls until a layout exists. The TV check is skipped on a v1 scene, which cannot hold services.
- No library bed is in the double band (1,200 to 1,500 mm); `double` uses the narrowest bed above 1,200 mm and the number's source says so.
- `proposeLayouts` itself refuses with open conflicts unless `anyway`, as a second guard beside the state machine.
- Weights reorder candidates only; item choice inside a strategy is unchanged.

Tests: design 81 to 107 (new `tb9.test.ts`, 26), contracts 211 to 220 (new `assistant.test.ts`, 9), ai 43 unchanged. Typecheck and lint clean for contracts and design; typecheck clean for api, worker, ai, mobile and web. The worktree needed package builds (`tokens`, `core`, `storage`, `db`, `ai`, `design`, `contracts`) before the app typechecks; no repo-wide check was run.

For TB9.2: `apps/worker/src/ai/usage-reset.ts` loops over every `AiCapability` with `::ai_capability`, so migration 0036 (`ALTER TYPE ai_capability ADD VALUE 'design_assistant'`) must land with this commit before any deploy.

## For phase TB9.2 (6 Nov 2026)

Branch `track-b/tb9-assistant` in `.wt-track-b`. Code commit `c2ab775`. Fake adapter only; no provider, key or SDK. Nothing pushed or deployed.

Files:
- `packages/db/migrations/0036_design_assistant.sql`: `ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'design_assistant'` (not used in the same file, since the migrator runs each file in one transaction); table `design_assistant_sessions` (id, project_id FK design_projects cascade, user_id FK users cascade, state with a check on the seven states, brief, turns at most 40 by check, open_conflicts, version, timestamps, unique (project_id, user_id), updated_at trigger), grants as `design_projects`. Drizzle mirror `designAssistantSessions`, `M17_DESIGN_ASSISTANT_TABLES`.
- `packages/db/seeds/028_design_assistant.sql`: merges `design_assistant` into `ai.capabilities` (false), `ai.limits` ({count 60, period_days 7, warn_at 50}, estimate), `ai.routes` (fake, `fake-text-1`, local) only where the key is missing; inactive `design_assistant/p1` prompt (schema `{}`; the step is checked in code).
- `packages/ai/src/fake-assistant.ts`: `fakeAssistantStep`, `FAKE_ASSISTANT_DEFAULT` (= `FAKE_OUTPUTS.design_assistant`), the user-text markers `ASSISTANT_PIECES_MARKER`, `ASSISTANT_BRIEF_MARKER`, `ASSISTANT_MEMBER_MARKER`. `hooks.ts`: `assistantIssues` as `OUTPUT_HOOKS.design_assistant` (rule `coordinate` for any key that would place or size, else `schema`).
- `apps/api/src/modules/design/assistant-turn.ts`: `assistantTurn` (pure turn), `assistantUserText`, `briefReady`, `FAKE_PLANT`, `ASSISTANT_MAX_TOOL_CALLS` 8, `ASSISTANT_MAX_RETRIES` 2, `ASSISTANT_CONFLICT_NOTE`. `design-orchestrator.service.ts`: `DesignOrchestratorService`. Controller routes in `design.controller.ts`; `DesignModule` imports `AiModule`, which now exports `AI_REGISTRY`.
- Contracts: errors, OpenAPI paths in `openapi/design.ts`, regenerated `openapi/tatva-api.generated.json`, CHANGELOG.
- Tests: `apps/api/test/design-assistant.e2e.test.ts`, `apps/api/test/ai/design-assistant-eval.test.ts`, `apps/api/test/ai/eval/design-assistant-v1.json`, `apps/api/test/assistant-rooms.ts`, `packages/ai/src/fake-assistant.test.ts`; updated `migrator.test.ts`, `settings-keys.test.ts`, `ai.e2e.test.ts`, `route-coverage.test.ts`, `contracts.test.ts`.

Routes (all under `/api/v1`, member session, owner only; 404 `NOT_FOUND` while `features.design_studio` or `ai.capabilities.design_assistant` is off, 404 `DESIGN_PROJECT_NOT_FOUND` for anyone but the owner):
- `GET /design/projects/:id/assistant` answers `AssistantSession` (an empty one in `intake`, `version` 0, `created_at` null when none is stored). No consent needed.
- `POST /design/projects/:id/assistant/turns` body `AssistantTurnRequest` `{text, client_turn_id}` answers 200 `AssistantTurnResult` `{session, turn}`. Errors: 400 `VALIDATION_FAILED`, 403 `AI_CONSENT_REQUIRED`, 429 `AI_LIMIT_REACHED` (`details.reset_at`) or `RATE_LIMITED`, 503 `AI_DISABLED` (`features.ai` off, kill switch, paused, no adapter, envelope, provider unavailable), 409 `DESIGN_ASSISTANT_STALE`. A repeat `client_turn_id` answers the stored turn (no run, no count).
- `POST /design/projects/:id/assistant/layouts` body `AssistantLayoutsRequest` `{anyway?}` answers 200 `AssistantLayoutsResult` (v2 candidates, `weights`, `conflicts`, `anyway`). 409 `DESIGN_BRIEF_CONFLICT` with `details.conflicts` while clashes are open and `anyway` is not true; 422 `DESIGN_ROOM_REQUIRED` with no room. Engine only: no consent, no run, no usage; session moves to `proposed`.
- `DELETE /design/projects/:id/assistant` answers 204 (start over; runs and usage stay).
- Error codes added: `DESIGN_BRIEF_CONFLICT` 409, `DESIGN_ASSISTANT_STALE` 409.

How a turn runs: flags and owner, `gateway.preflight` (flag, capability switch, kill switch, paused, route, consent), replay check, turn cap from `ai.limits`, envelope, registry resolve, PII strip, injection flag on the run params. In one transaction: the session row is inserted once and locked `FOR UPDATE`, the adapter is called (attempt 0, then up to 2 retries with a stricter system line while the hook finds issues), the tools run in code (`get_project_state`, `update_brief` when the patch is not empty, `ask_user` when asked, `check_conflicts` when there is a room), the guards run over the reply and the question, then one `ai_runs` row with the final status (`done`, `blocked_policy` with `POLICY_BLOCKED`, or `failed` with `EMPTY_OUTPUT`), tokens, cost, latency, provider and `output.blocked` and `output.detail`, one `ai_run_outputs` row (variant 0, for reports), one `ai_usage` count, and the session update `WHERE version = read version`.

Deviations and readings:
- Turns do not call `gateway.createRun`: it enqueues J-30 and inserts a `queued` row that would hold the one-active-run slot. The orchestrator writes the run once with its final status, as the intake check does; dedupe is on `client_turn_id`, not the 10-minute input hash (the same short answer can be a new turn).
- D-TB-81 says one model call a turn; the phase prompt asks for 2 retries on a parse failure. Built as up to 3 calls on a parse failure only; a clean step is one call. To be read again when a real adapter lands.
- Blocked reasons: a step the hook refuses for a coordinate key (all three attempts) is `policy` (run `blocked_policy`); any other unparsed step after 3 calls is `too_many_steps` (run `failed`, `EMPTY_OUTPUT`). Provider policy refusal is `policy`; other provider errors answer 503 and keep a failed run with `PROVIDER_UNAVAILABLE`, session unchanged.
- The generic `validateOutput` business rules are not applied: their measurement rule would block every traced length. The engine guards (G2, G6) apply instead.
- A turn with conflicts appends fixed copy with no number (`ASSISTANT_CONFLICT_NOTE`) to a reply that passed the guards. A blocked reply drops the question and a would-be `await_user` state becomes `briefing`; the brief patch is kept (it is typed and engine checked).
- `[[fake:output]]` in member text reaches the adapter only when `APP_ENV` is `local` or `test`; the guards and told lengths always read the text before the marker.
- `ai.limits` is now seeded (only this key), so `settings-keys.test.ts` no longer lists it as unseeded; other capabilities still read as uncapped and `GET /ai/status` is unchanged (tested).
- Layouts always answer v2 scenes (a new shape). Layout weights come from the stored brief.

Tests, before and after: api new `design-assistant.e2e.test.ts` 0 to 14 and `ai/design-assistant-eval.test.ts` 0 to 23 (22 briefs, all pass: 10 of 10 seeded clashes flagged before a layout, 4 of 4 untraced numbers and 3 of 3 phrases blocked, 0 coordinate changes, 3 of 3 clean briefs `ready`); ai 43 to 49; db migrator 119 to 123; design 107 and contracts 220 unchanged (assertions added). Passing: design-v2, design-bench, ai.e2e, ai-brief, ai-moodboard, ai-share, ai-boards-context, every test in `test/ai`, route-coverage, settings-keys. Typecheck and lint clean for api, worker, ai, db and contracts. Not passing here for an outside reason: `design.e2e` (setup skipped), `ai-room-analysis.e2e`, `ai-intake.e2e` (13 of 19): every presigned upload to the shared SeaweedFS on 9002 answers 500, and `files.e2e` (untouched by this phase) fails the same way, so these need a rerun once that store is healthy. No repo-wide check was run.

For TB9.3 (mobile):
- Send `x-tatva-scene-versions: 1,2` on every assistant call (layouts carry v2 scenes).
- Open the screen only when `GET /design/status` is enabled and `GET /design/projects/:id/assistant` answers 200; a 404 means the switch is off or not the owner.
- Turn: `POST /design/projects/:id/assistant/turns` with `{text (1 to 1,000), client_turn_id (a new uuid per message, kept for a retry)}`; render `turn.reply`, `turn.ask` (question and up to 4 suggestions), `session.brief` ("What I heard"), `session.open_conflicts` (amber, `rule_id`, `message`, `numbers`). `turn.blocked` not null means the reply is the fixed copy (`ASSISTANT_FALLBACK_REPLY`).
- Show "Show layouts" when `session.state` is `ready`, "Show layouts anyway" when `conflict`; `POST .../assistant/layouts` with `{}` or `{anyway: true}`; 409 `DESIGN_BRIEF_CONFLICT` carries `details.conflicts`.
- Report: `GET /ai/runs/{turn.run_id}` for `outputs[0].id`, then `POST /ai/runs/{run_id}/report` `{output_id, reason, note?}` with an `Idempotency-Key` header (needs `features.ai` on).
- Errors to handle: 403 `AI_CONSENT_REQUIRED` (consent sheet), 429 `AI_LIMIT_REACHED` (`details.reset_at`), 503 `AI_DISABLED`, 409 `DESIGN_ASSISTANT_STALE` (reload the session and resend with the same `client_turn_id`), 422 `DESIGN_ROOM_REQUIRED` (draw the room first).
- Start over: `DELETE /design/projects/:id/assistant` (204), or the member says "start over".

## For phase TB9.3 (6 Nov 2026)

Branch `track-b/tb9-assistant` in `.wt-track-b`. Code commit `9904b7e`. Mobile only: no contract, migration or API change; no package rebuilt. Nothing pushed or deployed. Not run on a phone or simulator (house rule).

Files:
- `apps/mobile/src/lib/design-assistant.ts`: `assistantApi` (`get`, `turn`, `layouts`, `startOver`), each parsed with the strict contract shape (`AssistantSession`, `AssistantTurnResult`, `AssistantLayoutsResult`, no content for 204); `PendingTurn` and `pendingFor` (a new uuid per message, the same one when the same text is sent again); `sendTurn` (on 409 `DESIGN_ASSISTANT_STALE` reads the session and resends once with the same `client_turn_id`); `conflictsFrom` (409 `DESIGN_BRIEF_CONFLICT` `details.conflicts`, strictly parsed); `resetAtFrom` (429 `AI_LIMIT_REACHED` `details.reset_at`); `useAssistantAvailable` (true on 200, false on 404 or any failure). The scene versions header is the API client's global one.
- `apps/mobile/src/app/design/[id]/assistant.tsx` (route, screen id `DS-06`, added to `screen-ids.ts`).
- `apps/mobile/src/components/design/assistant/`: `AssistantScreen.tsx`, `Bubble.tsx`, `BriefPanel.tsx`, `ClashCard.tsx`.
- `apps/mobile/src/components/design/LayoutCandidates.tsx`: the DS-03 candidates view, extracted and reused by DS-03 and the assistant; optional "Why this one" line.
- Edits: `DesignEditor.tsx` (chip), `DesignScreens.tsx` (uses `LayoutCandidates`), `copy.ts` (assistant copy, `WEIGHT_LABEL`, `CLASH_LABEL`, `BED_SIZE_LABEL`), `Button.tsx` and `Display.tsx` (`FilterChip`) gain an optional `testID`, `safety/BlockReportSheet.tsx` gains an optional `promise` line (null hides it).

Screens:
- DS-04 editor: chip "Talk it through" in the Plan tools row, only when `GET .../assistant` answers 200; opens `/design/[id]/assistant`.
- DS-06 assistant: lead line; "What I heard" card (room use, people, must keep by piece label, wants, six weights as three dots each, "Start over" with a destructive confirm, then `DELETE` and a fresh read); bubbles (member right, assistant left with `AITag`, a "Test answer" tag on the fake adapter, the question under the reply, "Report"); suggestion chips for the last turn's question (a chip sends its words); amber clash cards (message, rule id and rule title from the rule table or a kind name, every engine number with its source, "Change the brief" focuses the box); "Show layouts" when `ready` or `proposed` with no clashes, "Show layouts anyway (N clashes)" with clashes; layouts in `LayoutCandidates` with "Why this one" (the concerns weighted 2 or 3 the layout scores at least 0.5 on, by `weightsScore`); "Use this layout" saves the scene with the project version, as adapt does, then replaces to the editor. One text box and "Send" in the footer (1,000 characters, off while offline).
- Blocked turn: the server's fixed copy plus a small note; its question and chips are not shown.
- Errors: 403 `AI_CONSENT_REQUIRED` opens the existing `AIConsentSheet` (via `useAiConsent`) and keeps the text; 429 `AI_LIMIT_REACHED` says the day it resets; 503 `AI_DISABLED` a calm line; 422 `DESIGN_ROOM_REQUIRED` asks for the room size; 404 on the session read shows "not available".
- Report: the A-22 `BlockReportSheet` on the message target (named "Assistant", the person-promise line hidden), then `GET /ai/runs/{run_id}` for `outputs[0].id` and `POST /ai/runs/{run_id}/report` `{output_id, reason, note?}` through `aiApi.report` (Idempotency-Key). 409 reads as already reported, 404 as gone, 429 as the report limit.

testIDs: `talk-it-through`, `assistant-input`, `assistant-send`, `assistant-empty`, `member-bubble-<n>`, `assistant-bubble-<n>`, `assistant-report-<n>`, `assistant-reported-<n>`, `assistant-blocked-<n>`, `assistant-suggestions`, `assistant-suggestion-<i>`, `brief-panel`, `brief-weight-<key>` (and `brief-weight-<key>-on` per filled dot), `start-over`, `clashes`, `clash-<id>`, `clash-<id>-number-<i>`, `clash-<id>-change`, `show-layouts`, `show-layouts-anyway`, `candidates`, `candidate-<strategy>`, `why-<strategy>`. `<n>` is the turn index from 0.

Readings:
- No AI screen reported an output before; the A-22 sheet is reused rather than a new one.
- `DS-06` is a new screen id; the `ScreenId` pattern already takes it, so contracts are unchanged.
- "Use this layout" replaces the assistant with the editor (the editor under it may hold the old version; its save then answers the existing version conflict banner).
- After consent the member taps "Send" again; the text is kept.

Tests, before and after: mobile 2,012 to 2,027 (new `lib/design-tb9-screens.test.tsx`, 15: chip hidden on 404 and shown on 200, a turn with the AI tag and Report, a suggestion chip, the brief panel dots, clash numbers, layouts anyway with "Why this one" and apply, plain layouts and a 409 read as clashes, a blocked turn, the stale retry with the same `client_turn_id`, a retry after a failure keeping the id, the report call order with a key, start over, limit, disabled and consent errors, 404 note). All 104 mobile suites pass (design, TB-7, TB-8, A4 editor, screen ids, AI and brief screens included). Mobile typecheck clean; lint clean (token lint clean); prettier on every touched file. No repo-wide check was run (the phase prompt's full `pnpm check` is left to the merge phase, one at a time).

For TB9.4: walk the screen on the phone with the fake adapter (`[[fake:output]]` works only on local or test), with `features.design_studio` and `ai.capabilities.design_assistant` on for the walker.

## For phase TB9.4

Merge, deploy, update and walk (6 Nov 2026).

- Full `pnpm check` (run alone): 37 of 40 tasks first. Fixes: `packages/design` tb9 tests given a 30 s limit (`2043659`; each takes about 1.4 s alone, they timed out at 5 s under load); `design_assistant` added to `STAGING_AI_CAPABILITIES` with its caps test (`b47149a`); the db suite's SeaweedFS failures cleared once the shared local store was restarted. Reruns: db, design and the upload suites green; mobile `studio-search-tc4` passed alone (31 of 31) after a load timeout. Last full run 39 of 40 with only that mobile timeout.
- TC-14 merged into main first (`de92c82`); main merged into the branch (`1ed4cdd`, `migrator.test.ts` rebuilt with 0035 and 0036, settings count 75).
- Contracts 0.52.0 (`aacf5f6`). Merge `1c7d4aa` (`--no-ff`), pushed. TC-14's fix forward `7c75224` (deletion diff seeds `design_assistant_sessions`) followed; ci and images success on `7c75224` and `7ceed82`.
- Staging: api, worker, web, edge and edge-admin SUCCESS on `7c75224` (contains `1c7d4aa`; `7ceed82` was docs only and SKIPPED); healthz 200. `ai.capabilities.design_assistant` appended to the api `STAGING_FEATURES`; api redeployed SUCCESS.
- EAS update (preview, runtime 0.3.0, "TB-9 design assistant"): `78b55625-73be-4486-b9d0-f3b9d3af4bb6`.
- Smoke on staging (test number, 2,400 by 3,000 mm room): sign in; AI consent; turn 1 "Just me, a king bed and a desk, keep the wardrobe" 200, state `conflict`, `bed_too_wide`, run recorded; same `client_turn_id` again returns the same turn (1 turn); layouts 409 `DESIGN_BRIEF_CONFLICT`; layouts anyway 200 (1 candidate, 1 conflict); a move request answers `ask` with tools get_project_state, update_brief, ask_user, check_conflicts and the saved scene is unchanged (version 1); run read 200 (`design_assistant`, done); report 201; start over 204 and 0 turns; `/ai/status` capability keys unchanged; project deleted; logout. The untraced-number block is covered by the unit and e2e tests, not the smoke (the fake replies carry only traced numbers). Smoke script fixes on the way: AI consent uses the AI notice from `/ai/status`; the first room (2,800 by 3,600 mm) truly fits a king bed and a desk, so the clash room was made smaller.
- Walk: `17-BUILD-ROADMAP/phases/WALK-TB9.md` (R-501 to R-514), tracker "Tatva talk it through walk" https://claude.ai/artifact/AYxAhMUQDcc6zXsRgckY2c (db, user, assets; probe mark written, listed and deleted).

## For phase TB9.5

Records: `docs/development-phases.md` row; `05-STATUS-AND-SEQUENCE.md` TB-9 READY FOR FOUNDER WALK; report 06 TB-9 done note and B25; worktree `.wt-track-b` removed (branch merged). Next Track B Part: TB-10, benchmark harness and exports (no founder decision needed for the code). TB-11 waits on MVP-D-003, NB-15 and AI-07.
