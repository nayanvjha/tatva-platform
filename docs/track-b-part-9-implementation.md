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
