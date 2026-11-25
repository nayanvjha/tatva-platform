# G-28: Release readiness and documentation close-out

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-28-release-readiness` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-28` |
| Depends on | G-27 (journey test in three forms, phone walk recorded) |
| Gate | The production go-ahead is the founder's decision. This prompt prepares; it creates no production service and deploys nothing |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` only if a fix needs one (none expected) |
| Flags | none new. Produces the flag state table |
| Docs to read | `docs/15_QA_DEPLOYMENT.md` (all, section 8 is the checklist); `docs/00_MASTER_PLAN.md` sections 3, 7, 8; `docs/reverse-engineering/TECHNICAL_DEBT.md` rows TD-23, TD-29, TD-59, TD-60, TD-63, TD-64, TD-68, TD-71; `docs/deploy.md`; `docs/testflight.md`; every G record in `00_RUN_ORDER.md` |

## 1. Objective
Give the founder one honest page that says what is ready, what is gated, what is risky and what production would need, with evidence for each line. Close the release-related debt rows that can be closed in code or documents, mark superseded plans, and bring every Track G document up to date. Production stays dark until the founder decides.

## 2. Inspect first
- `docs/implementation-prompts/00_RUN_ORDER.md`: every row DONE, DONE WITH GAPS, SKIPPED or BLOCKED, with records.
- `docs/15_QA_DEPLOYMENT.md` section 8 checklist items, one by one.
- Feature flags: `packages/contracts/src/feature-flags.ts` and the seeds that create `features.*` rows; staging state via `GET /admin/features` (read only; the founder or a staff session reads it).
- Phone release config: `apps/mobile/eas.json` (`android-internal` sets production `APP_ENV` against the staging API; TestFlight key path on one machine, TD-59), `apps/mobile/app.config.ts` (updates URL, Sentry plugin, no in-app update check, no app links, TD-60), `docs/testflight.md`.
- Hard-coded hosts: `scripts/plan-beginner-staging-smoke.mjs`, `scripts/staging-act.mjs`, `apps/worker/src/env.ts` `PUBLIC_WEB_URL` default (TD-68); domain decision D-RW-10.
- Storage: one Railway bucket for both roles (TD-29); backups (TD-64).
- Data leaving India: `packages/ai/src/registry.ts` `dataLeavesIndia`; counsel D-RW-01 state (TD-23).
- Key expiry: Anthropic staging key expires 20 Dec 2026 (`docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md`).
- Older plan indexes with stale status headers (TD-71): `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/00-MASTER-INDEX.md` and the others listed in the debt row.
- Record: each checklist item's evidence path or the reason it is open.

## 3. Dependencies and gates
- Stop if G-27 is not DONE or DONE WITH GAPS.
- Items that need the founder (counsel, domain, production services, Apple and Google console steps, CI billing) are listed as founder actions, not done by the agent.

## 4. Tasks
1. **Release readiness report** `docs/RELEASE_READINESS.md`: the section 8 checklist with PASS, OPEN or FOUNDER for each item and an evidence path; a table of every G prompt with status and skipped parts; open gates with what each unblocks.
2. **Flag state table** in the same report: every `features.*` id added by Track G with its staging state and the proposed production state (default off), and the reason.
3. **Production change list** (a plan, not an action): services to create, variables by name only, separate private and media buckets (TD-29), Postgres PITR and Redis persistence settings (TD-64), worker health check path from G-26, edge routes (and the realtime route only if G-16 was approved), migration order, smoke checks, rollback by redeploying the previous image, and who presses each button.
4. **Phone release items (TD-59, TD-60):** correct `eas.json` profiles so environments come from EAS environments, not inline values; move the TestFlight key path out of the repository config into documented local setup; add an in-app over-the-air update check behind a flag; list app links (associated domains, asset links) as blocked on the domain decision. Changes to `eas.json` that alter a live profile are shown to the founder before merging.
5. **Hosts (TD-68):** scripts and the worker read the public host from one config; the undecided domain stays a founder item.
6. **Data leaving India (TD-23):** a short statement of which capabilities send what outside India, from `ai_runs.data_left_india` and the registry, for counsel; production stays blocked on counsel for real members.
7. **Keys:** a table of each provider key by name, where it is set, present or absent on staging, and known expiry; reminder to rotate the Anthropic key before 20 Dec 2026 if not already done.
8. **Superseded plans (TD-71):** add a "Superseded by Track G (date)" header line to the stale indexes named in the debt row; do not delete history.
9. **Docs close-out:** update `docs/00_MASTER_PLAN.md` section 2 ground truth and section 8 decision states, `docs/reverse-engineering/TECHNICAL_DEBT.md` closed rows, `docs/deploy.md`, and `00_RUN_ORDER.md`.
10. **Final checks:** one full `pnpm check` (only one at a time across worktrees); the API and web journey tests; record results.

Report outline for `docs/RELEASE_READINESS.md`:
1. Summary in plain words (one paragraph, no invented figures).
2. Checklist from `docs/15_QA_DEPLOYMENT.md` section 8 with state and evidence.
3. Prompt status table (copied from `00_RUN_ORDER.md` on the date written).
4. Open gates and founder decisions, with what each unblocks.
5. Flag state table.
6. Keys table (names only).
7. Production change list.
8. Risks, each with its owner and the debt row or decision it comes from.

## 5. Front end
Only the small in-app update check on the phone (behind a flag) if it fits; otherwise list it. No web screens.

## 6. Back end and database
None expected. If the readiness review finds a defect that needs code, fix it only if small and safe, otherwise record it as a blocker with its owning prompt.

## 7. AI or provider
None. Review only.

## 8. Security and privacy
- Variable names only in documents; no values, no hosts with secrets, no test numbers or codes.
- The readiness report states plainly that production would serve real members and needs counsel sign-off on data leaving India.
- Check that no feature flag defaults to on in production (test over the registry).

## 9. Errors and edge cases
A checklist item cannot be verified without staging access (mark FOUNDER with the exact step to read it); a prompt marked DONE whose acceptance evidence is missing (mark OPEN and list it); conflicting statements between documents (record which wins and why).

## 10. Tests
- Registry test: no Track G flag defaults on in production. `pnpm --filter @tatva/contracts test -- feature-flags`.
- Mobile config test for profiles if `eas.json` changes. `pnpm --filter @tatva/mobile test -- config`.
- `pnpm --filter @tatva/api test -- journey-g` and `pnpm --filter @tatva/web e2e -- journey-g`.
- One full `pnpm check`.

## 11. Acceptance
Done when:
1. `docs/RELEASE_READINESS.md` exists with every section 8 checklist item marked PASS, OPEN or FOUNDER and an evidence path for each PASS.
2. The flag state table lists every Track G flag.
3. The production change list is complete and nothing has been created in production.
4. TD-29, TD-59, TD-60, TD-63, TD-64, TD-68 and TD-71 are closed or listed with their founder action; TD-23 is listed for counsel.
5. Phone walk (after the founder asks for builds): install the latest TestFlight and Android builds, confirm the version and the update check message, sign in with a test number, open three journey screens, and record device names and OS versions.

## 12. Out of scope
Creating production services; switching DNS; store submissions; payments; counsel's review; any new feature.

## 13. Stop-and-explain points
- **Production:** the founder decides when and whether. Ask in chat with the change list; do nothing in the production environment without that answer.
- Any change to a live EAS profile.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`, with the founder actions under "What you need to do". Update the G-28 row in `docs/implementation-prompts/00_RUN_ORDER.md`. Record any number in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
