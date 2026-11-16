# ADR 0004: plan and room scenes stay separate, joined by one link

Date: 7 November 2026. Status: superseded on 16 November 2026 by ADR 0009 (D-EC-04). Was proposed, D-DS-008.

## Context

Two models exist. `PlanScene` (`plan-1`, `packages/contracts/src/plan.ts`) stores walls for a whole home and derives rooms. `DesignScene` v1 and v2 (`packages/contracts/src/design.ts`) describe one room by its inner faces, and installed phone builds parse them strictly, with versions negotiated by the `x-tatva-scene-versions` header (D-TB-56, `packages/contracts/src/headers.ts`).

## Decision

The two models are not merged. DS-007 adds a pure projection from a plan room to a room scene and a reconcile that reports differences without applying them. DS-037 adds the stored link between a plan room and a room project (proposed name `plan_room_links`).

## Consequences

- Saved room projects and installed app builds keep working.
- A change in one model reaches the other only through the projection and a person's choice.

Checked against: `packages/contracts/src/plan.ts`, `packages/contracts/src/design.ts`, `packages/contracts/src/headers.ts`, `docs/decision-log.md` (D-TB-56).
