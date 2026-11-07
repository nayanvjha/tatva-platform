# ADR 0003: one design engine in three runtimes

Date: 7 November 2026. Status: proposed (REVIEW by the founder), D-DS-007.

## Context

The Plan Studio edits plans in the browser, the API stores them, and later the worker will read them for recognition and drawing sheets. If each place had its own geometry and checks, the browser could claim a status the server would not reach.

## Decision

`@tatva/design` is pure TypeScript with no input or output: no network, storage, clock or unseeded randomness. The same functions run in the browser editor, in the API (`PlansService.prepare` re-runs `normalisePlanProvenance`, `validatePlan` and `statusLadder` on every write) and, later, in the worker. The plan generator is deterministic: its `seed` is the variant's position (1 to 3) and it uses no random numbers (`packages/design/src/plan/generate.ts`).

## Consequences

- No engine function may call `Date.now()`, `new Date()`, `Math.random()`, `fetch` or storage. The one exception today is the TB-10 benchmark harness, which takes `clock` and `runDate` as options and only defaults to the clock (`packages/design/src/benchmark/index.ts`); it is a test tool, not part of the plan path.
- The server is always the authority on findings and status; the browser shows a preview.

Checked against: `packages/design/package.json`, `packages/design/src/plan/generate.ts`, `packages/design/src/benchmark/index.ts`, `apps/api/src/modules/plans/plans.service.ts`.
