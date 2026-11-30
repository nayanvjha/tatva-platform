# One Tatva AI call path in the API: `callCapability()`

W0.05 Part B (Scenario 2, 29 November 2026; binding decision AD-S2-09: one Tatva AI call path, the
model proposes and deterministic code decides).

## Where

`apps/api/src/modules/ai/call-capability.ts` is the only place in the API that calls an adapter
resolved from `ai.routes`. The grep test `apps/api/test/single-call-site.test.ts` fails, naming the
file and line, when any other source file calls an operation on a resolved route's `primary` or
`fallback`. Reading `.features` is not a call. One named exception: the image estimate in
`AiGatewayService.reserve()` (pricing for J-30 image runs, owned by W0.02 Part 5).

The worker's J-30 path keeps its own retry ladder (`apps/worker/src/ai/run.ts`); the helper copies
its rules.

## The five inline paths that use it

| Path | Capability | File |
| --- | --- | --- |
| Photo intake check | `room_analysis` | `apps/api/src/modules/ai/intake.ts` |
| Design assistant turn | `design_assistant` | `apps/api/src/modules/design/design-orchestrator.service.ts` |
| Plan Tatva AI (brief, edit, explain, interpret) | the plan inline capabilities | `apps/api/src/modules/plans/plan-ai.service.ts` |
| Improve (prompt assist) | `design_spec` | `apps/api/src/modules/workspace/prompt-assist.ts` |
| Workspace chat turn | `design_turn` | `apps/api/src/modules/workspace/workspace-turns.service.ts` |

## Rules

- `rate_limited` and `unavailable`: one retry on the same route after 250 ms, then the fallback.
- `timeout`, `malformed`, and an answer that fails its zod contract: straight to the fallback (no
  retry on the same route, so the worst case is one timeout per route).
- `policy`, `refused`, `oversize`, `bad_request`, `input_rejected`: the call ends at once.
- When every route fails, the last error is rethrown, so each path answers the same error code it
  answered before W0.05. A contract failure on every route is `CapabilityOutputInvalid` (kind
  `malformed`), carrying the last answer for the path's own mapping.
- A path's policy hook (for example the plan hooks, the prompt-assist hook) still decides a
  refusal; a hook finding is never a reason to ask another model.
- No extra provider call on success.

## The usage row and the envelope reserve

`CapabilityRun.start` takes `pg_advisory_xact_lock(hashtext('ai_envelope'))` (the key W0.02 Part 5
uses in `createRun`), reads the month spend and inserts the call's one `ai_runs` row in one short
transaction of its own (never the caller's, never across a provider call). When month spend plus
the estimate passes `ai.envelope_paise_month` it refuses with 503 `AI_DISABLED` reason `paused`.

The row is provisional until the path's final write: status `cancelled`, no error code, `finished_at`
null, progress stage `calling` and the estimate in `cost_paise` (not listed on Home, which lists
failed runs; a row a crashed process leaves keeps its estimate in the month spend). `monthSpend` sums `cost_paise` of every row in
the month, so a request that starts while this one is in flight sees the reservation. The status is
never `queued`, `running` or `partial`, so the row takes no active-run slot (index
`ai_runs_one_active_per_cap_uq`), no `max_active` slot and no reaper pass.

`CapabilityRun.finish` writes the real outcome on the same row inside the path's final transaction.
`CapabilityRun.settle` (always in a `finally`) closes a row that `finish` never committed: kept
failed with its estimate when a provider call was made, `cancelled` at no cost when none was. A
provisional row can be seen for the length of one call in the staff run list.

## `ai_runs.answered_model`

Migration 0092. The model that answered when a fallback route answered; null when the primary
answered, when nothing answered, and for every run before 29 November 2026 and every worker run.
Staff see it on the console run page (`/console/ai/runs/:id`, "Answered by fallback") through
`AdminAiRunDetail.run.answered_model`.

## Native structured output

Unchanged by W0.05: `ANTHROPIC_NATIVE_SCHEMA` stays unset on every service, so every capability
uses the prompt-embedded schema path. Switching it on per capability waits for the W1 benchmark.
