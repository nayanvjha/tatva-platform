# ADR 0008: trust fields are server-owned

Date: 7 November 2026. Status: accepted, restating D-PS-05, D-PS-22 and D-TB-03 for the Studio; D-DS-012.

## Context

The status ladder's last steps (professionally reviewed, site verified, execution approved) mean a named person stood behind the plan. A client that could send those fields could forge them.

## Decision

Reviews, `site_verified` provenance and execution approval are written only by their own endpoints, by named, authorised people. The plan save route keeps the stored reviews and drops the client's (`PlansService.prepare`, D-PS-22). `normalisePlanProvenance` downgrades `site_verified` to `sensor` unless a site-verification review exists on that version. The room designer follows the same rule (D-TB-03). No worker job, AI capability or staff shortcut sets these fields.

## Consequences

- Review endpoints (DS-054) and site verification (DS-055) are the only ways up the last three steps.
- Execution approval is not yet enforced beyond needing a stored review; DS-054 adds it.

Checked against: `apps/api/src/modules/plans/plans.service.ts`, `packages/design/src/plan/model.ts`, `packages/design/src/plan/validate.ts`, `docs/decision-log.md` (D-PS-05, D-PS-22, D-TB-03).
