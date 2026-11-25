# G-nn: Title (prompt template)

Copy this skeleton for any new Track G prompt. Keep every heading, in this order. Write "None" under a heading that does not apply; never delete it. Format follows `TATVA-DOCS/37-AI-ENGINE-AND-CANVAS/15-IMPLEMENTATION-PROMPTS/AE-01-TOOL-REGISTRY.md`, extended for Track G. British spelling, no em dashes, no invented figures (cite a source or write "estimate").

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-nn-<slug>` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-nn` |
| Depends on | Prompt ids that must be DONE first (from `docs/00_MASTER_PLAN.md` section 6) |
| Gate | Founder decision ids from section 8, or "none" |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`; say what kinds are expected (migration, seed, contracts minor) |
| Flags | New `features.<name>` ids, seeded off; on for local and staging only |
| Docs to read | Plan files and sections (including `docs/database/DATA_MODEL.md`, `docs/api/API_PLAN.md`, `docs/testing/TEST_STRATEGY.md`, `docs/15_QA_DEPLOYMENT.md`, `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md` where relevant); earlier prompts' records |

## 1. Objective
Two to five sentences: what exists after this prompt that did not exist before, and for whom.

## 2. Inspect first
- Real repository paths (checked with grep when the prompt was written) and what to look for in each.
- Record: the facts the build depends on. If a fact contradicts this prompt, write it in the record and adapt; do not force the plan.

## 3. Dependencies and gates
- Which earlier prompts must be DONE, and what to do if one is not (stop, or build the part that does not need it).
- Which founder decisions gate which part. A gated part is **skipped and listed** in `docs/implementation-prompts/00_RUN_ORDER.md`, not faked.

## 4. Tasks
Numbered, concrete, in build order. Each task names files or packages.

## 5. Front end
Web, console and phone screens: what each shows, its states (loading, empty, error, not set up, offline), and the primitives and icons it uses (G-01, G-02).

## 6. Back end and database
- Tables and columns (migration header states purpose, deletion coverage and rollback, as `0065_sharing_and_projects.sql` does).
- Contracts (zod in `packages/contracts`), version bump.
- Routes with `@Access` policy, `@RateLimit` bucket id, and error codes.
- Queues and jobs: deterministic jobId, claim pattern, cancellation, sweep.
- Deletion coverage: J-10 (`apps/worker/src/jobs/deletion.ts`) and J-15 (`apps/worker/src/media/purge-files.ts`).

## 7. AI or provider
Capability, adapter, prompt version, fake fixture. The `fake` adapter runs only in local and test. Without a key the feature says "not set up yet". Write "None" if no AI or outside provider is involved.

## 8. Security and privacy
Ownership checks, roles, signed URL lifetimes, what leaves India, audit rows, rate limits, what is never logged.

## 9. Errors and edge cases
List each failure and the exact behaviour and message.

## 10. Tests
Named suites and package-scoped commands, for example `pnpm --filter @tatva/api test -- <pattern>`. Only one `pnpm check` at a time across all worktrees. Record anything that cannot run locally (for example storage-bound suites while local SeaweedFS is broken, TD-70) and why.

## 11. Acceptance
"Done when" items, each measurable. For UI: screenshots at 375, 768 and 1280 px wide. For phone-facing work: a founder phone walk script (iPhone TestFlight and the low-end Android phone; never a laptop simulator).

## 12. Out of scope
What this prompt must not touch, and which prompt owns it.

## 13. Stop-and-explain points
Irreversible or costly choices that need a short options note to the founder before code: migrations that drop or rename, a new always-on service, a new vendor holding member data, a change to the project or scene source of truth.

## 14. Reporting
1. Technical completion report: files, migrations, seeds, contracts version, routes, flags, tests and results, debt rows closed.
2. "What happened, in plain words" with the headings in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update this prompt's row in `docs/implementation-prompts/00_RUN_ORDER.md` (status, date, record link, skipped parts).
4. Record every number taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead in chat: staging deploys automatically from GitHub `main` once CI passes, so a push is a staging deploy (`docs/15_QA_DEPLOYMENT.md` section 2). No EAS build or update unless the founder asks.
