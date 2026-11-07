# ADR 0006: Studio AI sits behind the gateway

Date: 7 November 2026. Status: accepted, restating D-MB8-01 and D-TB-08 for the Studio; Studio rows proposed (REVIEW), D-DS-010.

## Context

The platform already has one door for AI runs: the gateway in `apps/api/src/modules/ai/gateway.service.ts`, adapters in `packages/ai`, and the worker runner `apps/worker/src/ai/run.ts`. Only fake adapters exist (D-MB8-01). MVP-D-003 is zero user-facing AI in the MVP, and OD-02, OD-03 and OD-08 are open.

## Decision

Every Studio AI capability is added to `AiCapability` (`packages/contracts/src/ai.ts`) and `packages/ai/src/registry.ts`, with a switch in `ai.capabilities` that is off in every seed. It starts with a fake adapter, and its output is parsed by a contracts schema before use. AI never writes geometry, dimensions or orientation directly, never touches the ledger, payments or approvals, and never trains on member uploads.

## Consequences

- No Studio capability exists yet; each later AI prompt is gated and builds only the fake path with switches off until the founder decides.
- Plan Studio words stay fixed grammars (D-PS-14) until then.

Checked against: `apps/api/src/modules/ai/gateway.service.ts`, `packages/ai/src/registry.ts`, `packages/ai/src/fake.ts`, `packages/ai/src/licence.ts`, `packages/contracts/src/ai.ts`, `apps/worker/src/ai/run.ts`.
