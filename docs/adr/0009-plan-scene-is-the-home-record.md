# ADR 0009: the plan is the home's record; a room design is a linked view of a plan room

Date: 16 November 2026. Status: accepted (founder decision D-EC-04, recorded 14 Nov 2026). Replaces ADR 0004.

## Context

ADR 0004 kept `PlanScene` (whole home, `packages/contracts/src/plan.ts`) and the room scene (`DesignScene` v1 and v2, `packages/contracts/src/design.ts`) apart, joined by one link. The home design ecosystem (TATVA-DOCS/36, decision D-EC-04) decided that `PlanScene` becomes the one source of truth for a home, a room in the phone room designer becomes a view of a plan room, and this happens in stages, with installed phone builds kept working and no big-bang rewrite.

## Decision

1. `PlanScene` is the record of a home. New features that need the shape of a home (3D, products in place, quantities, Vastu) read the plan.
2. Stage 1 (EC-012 stage 1, the DS-037 work): opening a plan room in the room designer projects it with DS-007's `projectPlanRoom` and stores an ordinary design project whose first version is that scene, with a `plan_room_links` row holding the common base. Differences are worked out on read with `reconcilePlanRoom` and shown to the person, who marks them reviewed. Nothing is copied across in either direction.
3. Stage 2 (a later prompt): edits in the room designer on a linked room are written to the plan through plan commands, and the plan is re-projected for the phone; furniture is mapped between `SceneObject` and `PlanFurniture`. It is not started until stage 1 has been walked on the phone.
4. The phone keeps reading and writing `DesignScene` v2 through the existing routes until stage 2 lands, so every installed build keeps working. New phone reads come on new routes (`GET /design/projects/{id}/plan-link`), never as new fields in the strict project responses.

## Consequences

- Rooms opened from a plan and rooms made on the phone look the same to old builds.
- Until stage 2 a room and its plan room can drift; the person always sees how, and nothing changes behind their back.
- A new room made on the phone is not yet a plan with one room (spec EC-D-02); that waits for stage 2.

Checked against: `packages/design/src/plan/room-link.ts`, `packages/db/migrations/0048_plan_room_links.sql`, `apps/api/src/modules/plans/room-links.service.ts`, `TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/03-DECISIONS.md` (D-EC-04).
