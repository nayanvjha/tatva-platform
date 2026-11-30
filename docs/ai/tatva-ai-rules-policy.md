# Tatva AI rules policy

Scenario 2 W1.03, 30 Nov 2026. Status: written for the founder to adopt (WP-12). One page; each rule names the code that enforces it and the test that fails if the code stops doing so.

## What a Tatva AI output is

Every output carries one of the output levels of W1.01. The level is set by Tatva's own records, never by Tatva AI.

| Level | What it is | What it is not |
|---|---|---|
| 1. Visual idea only | A picture to explore a look | Not measured, not checked |
| 2. Measured layout | A plan with sizes | Sizes may be estimates; nothing checked |
| 3. Editable model, checked | Tatva's rule checks passed | Not a professional review |
| 4. Technical drawing, needs professional review | A professional's approval is recorded | Not a building permission |

Level 5 (built and handed over) needs the handover record of a later wave.

## The rules

1. **No safety, certification or approval claim.** Tatva AI never says a design is safe, strong, certified, approved or code compliant. It may repeat such a finding only when it cites a validation record id that the API passed for that run (`[VR-<uuid>]`). Professional drafts that the professional edits and signs (`pro_brief`, `boq_draft`) may cite a standard; nothing that reaches a homeowner may.
   *Enforced by:* `withCertificationGuard` on every member-facing text capability (`packages/ai/src/hooks.ts`) and `turn-guard.ts` for the design chat. *Tests:* `packages/ai/src/policy.test.ts`, `packages/contracts/src/design-status.test.ts`.
2. **Tatva AI proposes; code decides.** Tatva AI never sets a size, a compliance result, a requirement status of "met" or an approval. Sizes come from the plan engine, checks from Tatva's rule table, approvals from a person (W0.04).
   *Enforced by:* the output hooks' measurement checks and the approvals service. *Tests:* `apps/api/test/ai-never-approves.test.ts`, `packages/ai` hook tests.
3. **Every picture says what it is.** A Tatva AI picture is always level 1, on screen, in shared links and in exported files, beside the burned-in "Made with Tatva AI" mark.
   *Enforced by:* `outputLevel` (`packages/contracts/src/output-level.ts`), the badges and the export footers. *Tests:* `output-level.test.ts`, `apps/web/src/output-level-coverage.test.ts`.
4. **Every run is recorded.** Each run keeps its provider, model, prompt version and cost in `ai_runs`, so any output can be traced.
   *Enforced by:* `callCapability()`, the one call path (W0.05). *Tests:* `apps/api/test/single-call-site.test.ts`.
5. **No release without a scorecard.** A capability is switched on only when its latest scorecard against the benchmark home does not say reject or do not use, and any safety failure rejects.
   *Enforced by:* the settings guard (W1.02). *Tests:* `apps/api/test/admin-ai-scorecard.e2e.test.ts`.

## How confidence and limits are told

- Room readings give confidence as a word (high, medium, low), never a bare number.
- Limits are said in plain words next to the output (the level hint, the "not a plan" line, the sheet note "Concept drawing: not for construction until professionally reviewed and site verified").
- What leaves India and when is decided by counsel (D-RW-01); this policy does not decide it.
