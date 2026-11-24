# G-10: Project spine and shared asset library

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-10-project-spine` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-10` |
| Depends on | G-05 |
| Gate | D-G-04 (which table is the spine). Default: extend `home_projects` (migration 0048) with `project_members` and a polymorphic `project_assets`. **Stop-and-explain point**: inspect, write the options note in the record, then the migration; stop for the founder if the evidence contradicts the default |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: one migration (columns and tables), one seed (flag, limits), one contracts minor bump |
| Flags | `features.project_spine` (new, seeded off; registry id `project_spine`) |
| Docs to read | `docs/00_MASTER_PLAN.md` sections 3, 4, 8, `docs/03_PRODUCT_ARCHITECTURE.md` section 5, `docs/database/DATA_MODEL.md` sections 1, 4, 12, `docs/api/API_PLAN.md` sections 1, 3, `docs/13_BACKEND.md` sections 2, 2.2, 3, `docs/06_APPLICATION.md` sections 3 to 5, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-01, TD-08, `docs/testing/TEST_STRATEGY.md` row G-10 |

## 1. Objective
Make one project the container for everything a member makes: saved collection items, uploads, Studio versions, AI outputs, plans, boards, and later canvas documents, videos and exports. Add project-level members with the roles `editor`, `commenter`, `viewer` (the set in `plan_members`, migration 0053), a `projectAccess` helper every project-scoped query uses, project and library screens on web and phone, and "save to project" from Collections. Assets point at existing rows and files; they never own bytes.

## 2. Inspect first
- `packages/db/migrations/0048_home_projects.sql` (`home_projects`: `owner_user_id` `ON DELETE RESTRICT`, `brief`, `requirements`, `design`, `archived_at`, `deleted_at`; `home_plans.project_id` backfill), `0065_sharing_and_projects.sql` (adds `redesign_shares`, `home_project_steps` and design approval; **it adds no project membership table**), `0053_plan_sharing.sql` (`plan_members`: roles `editor`, `commenter`, `viewer`; status includes `left`, which DATA_MODEL omits), `0041_project_record.sql` (`projects`, a homeowner and professional pair, not the spine), `0026_design_projects.sql`, `0047_redesign_versions.sql`, `0067_ai_engine_schema.sql` (`ai_file_is_owned_by_project()` at about line 222, RESTRICT file FKs).
- `apps/api/src/modules/home-projects/` (13 routes; `home-project-team.service.ts` derives "people" from the plan members of the project's plans), `apps/api/src/modules/plans/plan-access.ts` (404 not 403 pattern), `packages/db/src/visibility.ts`.
- Deletion: `apps/worker/src/jobs/deletion.ts` (J-10), `apps/worker/test/deletion.test.ts`, `deletion-diff.test.ts`, `apps/api/test/deletion.e2e.test.ts`, `apps/worker/src/media/purge-files.ts` (J-15).
- Where Studio and redesign projects attach to a home project today (`design_projects`, `room_redesigns.project_id`, `workspace_edits.project_id`).
- Web member shell from G-03 (`/projects`, `/library`); phone `apps/mobile/src/app/plans/project/[id].tsx` and `apps/mobile/src/app/projects/`.
- Record in the options note: (a) is `home_projects` the right spine given the four other project concepts; (b) is a new `project_members` needed, or should project people stay derived from `plan_members`; (c) how existing redesign projects and boards link without destructive migration; (d) the role of `owner_user_id ON DELETE RESTRICT` in J-10 order.

## 3. Dependencies and gates
- G-05 DONE or PARTIAL.
- **Stop-and-explain (D-G-04).** Before any migration, write the options note (at least: A extend `home_projects` per DATA_MODEL section 4; B extend `design_projects`; C a new `projects` table) with evidence and a recommendation. Proceed with A if the evidence supports it. **Stop and ask the founder** if: another table is a clearly better spine, a column on an existing table must be dropped or renamed, or existing data must be moved rather than linked.
- `ai_runs.project_id` is G-11's column; do not add it here.
- Canvas and video asset FKs are added by G-13 and G-18; create the nullable columns only if DATA_MODEL keeps them, without FKs.

## 4. Tasks
1. Options note (section 3); then the migration with a 0065-style header (purpose, deletion coverage, rollback order).
2. `home_projects`: add `cover_file_id` (`ON DELETE SET NULL`), `last_activity_at` and the activity index per DATA_MODEL section 4.
3. `project_members` per DATA_MODEL section 4, role CHECK `editor|commenter|viewer`, status set aligned with `plan_members` (include `left` unless the note says why not), phone hash and last-4 checks copied from 0053.
4. `project_assets` per DATA_MODEL section 4: `kind`, one typed FK column per kind with a CHECK that exactly the column for `kind` is non-null, `source_kind`, `made_with_ai`, provenance jsonb (03 section 5.2: `origin`, `licence_id`, `rights` snapshot, `ai_run_id`, `model`, `parent_asset_id`, `data_left_india`, `measurement_state`), server-written only (ADR 0008 "trust fields are server-owned").
5. Teach `ai_file_is_owned_by_project()` about `project_assets.file_id` so J-15 never purges a file still referenced.
6. `projectAccess(actor, projectId, need)` with need `view`, `comment`, `edit`, `owner`, returning owner, editor, commenter, viewer or none; missing access answers 404. Put it in `apps/api/src/modules/home-projects/project-access.ts` (or `modules/projects/` as `13_BACKEND.md` section 3 proposes; record the choice). Existing home-project routes adopt it without changing their behaviour for owners.
7. Routes per `API_PLAN.md` section 3: `GET, POST /home-projects/:id/assets`, `PATCH, DELETE /home-projects/:id/assets/:assetId`, `GET, POST /home-projects/:id/members`, `PATCH, DELETE /home-projects/:id/members/:memberId`, `POST /me/project-invites/:id/accept` and `/decline`. `@Access` as listed (`HOMEOWNER +web` with `proj(need)`, `MEMBER` for accept), `@RateLimit` ids `projects.assets.list`, `projects.assets.write`, `projects.members.invite`, idempotency key on creates. Errors `PROJECT_NOT_FOUND`, `ASSET_KIND_MISMATCH`, `MEMBER_LIMIT_REACHED`.
8. Rights on use: creating an asset of kind `library_asset` or `studio_design` snapshots the licence rights; any later AI or export use re-checks the live licence (03 section 5.2 rule 3) through a shared helper.
9. Linking, not moving: a backfill links existing owner data into each owner's projects as assets (plans already have `project_id`; redesign projects and boards get assets in a project chosen by rule in the note, for example a "My designs" project created per owner if none exists). The backfill is idempotent and writes nothing destructive.
10. Save to project from Collections: extend the G-07 save action with a project picker (boards stay as they are).
11. Notifications: invite, accept and removal notices using the existing notification catalogue pattern; audit rows for member added or removed.
12. Shared policy constants for new code in `apps/api/src/common/access/policies.ts` (TD-08), used by the new routes only.

## 5. Front end
- Web member shell (G-03, behind `features.web_member_shell` and `features.project_spine`): `/projects` list (cover, name, last activity), `/projects/[id]` overview (assets grid by kind with filters, people with roles, steps from `home_project_steps`), `/library` (all assets across projects, filter by kind, source and "Made with AI"). Kit primitives and registry icons only; `ImageFrame` for covers; empty states per 06 section 7.2.
- Phone: Projects and Library rows on Home and in Account (five tabs unchanged); project overview as a pushed screen with a People section replacing the separate `plans/project/[id].tsx` people view (keep the route, redirect).
- No placeholder buttons: "Open in Studio", "Send to Canvas", "Animate" on an asset are absent until G-12, G-13, G-18 make them work.

## 6. Back end and database
- Tables in section 4; Drizzle mirror and a parity test (`packages/db/src/project-spine-schema.test.ts`).
- **Deletion coverage**: J-10 deletes a member's projects first (cascades `project_members` and `project_assets`), releasing RESTRICT file FKs, then the account; a member's deletion removes only their membership rows. Update `apps/worker/src/jobs/deletion.ts`, `apps/worker/test/deletion.test.ts` and `apps/api/test/deletion.e2e.test.ts` in this prompt.
- All new routes added to `route-coverage.test.ts`, `rate-limit-coverage.test.ts`, the OpenAPI register, and `event-coverage.test.ts` for `project_asset_added`, `project_member_invited`.

## 7. AI
None in this prompt. Provenance fields for AI assets are filled from `ai_runs` when assets are created by G-11 and G-12.

## 8. Security and privacy
- Every project-scoped read and write joins `projectAccess`; a stranger gets 404.
- Viewers and commenters cannot create or delete assets; editors cannot manage members; only the owner can.
- Invite by phone stores only a hash and last four digits, as 0053.
- Provenance is server-written; clients cannot set `made_with_ai`, `licence_id` or `rights`.

## 9. Errors and edge cases
- Asset pointing at a row the actor cannot read: refused with 404.
- The same item saved twice to one project: return the existing asset (idempotent).
- Owner deletes the project: assets hidden with it; versions and originals stay until the module's own retention.
- Member invited by phone signs up later: invite resolves on sign-in, as plan invites do.
- Member limit: setting `projects.max_members` (value set at build, labelled a target).

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/db test`: migration on a fresh database and on local data; parity; exactly-one CHECK per kind.
- `pnpm --filter @tatva/api test`: `project-access.e2e.test.ts` matrix (owner, editor, commenter, viewer, stranger, deleted account) over every new route; assets CRUD; rights snapshot and re-check after licence withdrawal; invite, accept, decline; route and rate-limit coverage; existing `home-projects` e2e unchanged.
- `pnpm --filter @tatva/worker test`: J-10 deletion covers `project_assets`, `project_members`; J-15 skips files referenced by assets; backfill idempotent.
- `pnpm --filter @tatva/web test` and `pnpm --filter @tatva/mobile test`: project and library screens in each state.

## 11. Acceptance
Done when:
1. The options note is in the record before the migration commit.
2. A saved collection item appears as a project asset with provenance; a Studio version and a plan appear in the same project.
3. The access matrix e2e passes, and a stranger gets 404 on every project route.
4. Account deletion removes every new row and releases files (e2e).
5. Screenshots of `/projects`, `/projects/[id]` and `/library` at 375, 768 and 1280 widths.
6. Founder phone walk (iPhone TestFlight and the low-end Android phone, after a build the founder asks for): open Home, tap Projects, open a project, check assets and People show; save a design from Collections into this project; reopen the project and check it is there; open Library and filter by "Made with AI".

## 12. Out of scope
`ai_runs.project_id` (G-11); canvas and video FKs (G-13, G-18); team or studio accounts for professionals; realtime (G-16).

## 13. Stop-and-explain points
- D-G-04, as section 3. Stop for the founder if the evidence contradicts the default.
- Any change to the `projects` (0041) pair guard: stop.
- Any backfill that moves rather than links data: stop.

## 14. Reporting
1. Technical report: options note, migration, seed and contracts numbers, routes, backfill counts, tests and results, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`, including the phone walk steps.
3. Update the G-10 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes, and it would run this migration and backfill on staging.
