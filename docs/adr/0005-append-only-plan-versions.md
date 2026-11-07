# ADR 0005: plan versions are append-only

Date: 7 November 2026. Status: proposed (REVIEW by the founder), D-DS-009.

## Context

Reviews and approvals refer to a version number. If a version could change or disappear, a review could end up describing a plan nobody approved.

## Decision

Every save writes a new `home_plan_versions` row with the server's findings and status (`PlansService.create` and `PlansService.save`). Restoring an old version writes a new version (DS-011). No route deletes a single version. Deleting a plan is a soft delete (`home_plans.deleted_at`, `PlansService.remove`), and the account deletion job erases the member's plans whole, versions by cascade (`apps/worker/src/jobs/deletion.ts`).

## Consequences

- Storage grows with every save, bounded by `limits.plans.versions_per_plan` (500, seed 031).
- History, compare and review flows can rely on a version never changing.

Checked against: `apps/api/src/modules/plans/plans.service.ts`, `packages/db/migrations/0039_home_plans.sql`, `packages/db/seeds/031_plan_studio_settings.sql`, `apps/worker/src/jobs/deletion.ts`.
