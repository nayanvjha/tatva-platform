# G-10 record: project spine and shared asset library

Date: 25 Nov 2026. Branch `claude/track-g-10-project-spine`, cut from `main` `02567b74`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-10-PROJECT-SPINE.md`. Numbers reserved: migration **0073**, seed **072**, contracts **0.143.0**.

## 1. Options note (D-G-04 stop-and-explain), written before the migration

### Evidence

- `home_projects` (0048): one owner (`owner_user_id ... ON DELETE RESTRICT`), name, brief, requirements, design, archive and soft delete. `home_plans.project_id` already points at it (backfilled one project per plan). `home_project_steps` and the design approval (0065) hang off home and design projects. Thirteen routes in `apps/api/src/modules/home-projects/`; the web member shell's `/projects` and the phone's `projects/` screens already list home projects.
- The other project concepts are narrower: `design_projects` (0026) is one Studio or AI Redesign session (its `room_redesigns`, `redesign_versions`, `workspace_*` rows cascade from it); `projects` (0041) is a homeowner and professional pair for estimates and payments (a contract record, guarded, not a container); plan projects are `home_plans` rows that already sit inside a home project.
- People: 0065 added **no** project membership table; "people" on a home project are derived from the `plan_members` of its plans (`home-project-team.service.ts`). A project without a plan therefore has no way to share.
- J-10 deletes boards and design projects before home projects (`apps/worker/src/jobs/deletion.ts`), and `home_projects.owner_user_id` is RESTRICT, so J-10 must delete the member's home projects explicitly (it does), which is when cascading project rows go.

### Options

| Option | For | Against |
|---|---|---|
| A. Extend `home_projects` (DATA_MODEL section 4): cover and activity columns, new `project_members`, new polymorphic `project_assets` | Already the container the member sees on web and phone; plans already inside it; additive only | Design projects and boards link by asset rows, not by a column |
| B. Extend `design_projects` | Studio data already there | One room session, not a home; plans, boards and uploads would not fit; changes a table AI jobs write to |
| C. A new `projects` table | Clean start | A fifth project concept (TD-01); every screen and route would move; data would have to be moved, which the prompt forbids |

### Answers

(a) **`home_projects` is the right spine**: it is the only one that is a home, owned by a member, already listed as "Projects", with plans inside. (b) **A new `project_members` is needed**: deriving people from `plan_members` cannot share a project that has no plan; plan members stay as they are for plans (and the older `GET /home-projects/{id}/people` still derives from them); the new People list is `project_members`. Status set copies `plan_members` including `left`. (c) **Link, never move**: existing design projects and boards get asset rows (`redesign_version`, `board`) in a per-owner "My designs" home project, created only if the owner has none of that name; nothing is updated in place or deleted, and the backfill is idempotent (unique partial indexes) and runs as a worker job only while `features.project_spine` is on, so staging and production data do not change when the migration lands. (d) `owner_user_id ON DELETE RESTRICT` stays; J-10 already deletes the member's home projects, which now also cascades their `project_members` and `project_assets`; J-10 additionally deletes the member's own memberships and the assets they added to other members' projects, so nothing of theirs remains.

### Choice

**Option A** (the D-G-04 default, DECIDED in master plan 8.1). No column is dropped or renamed, the `projects` (0041) pair guard is untouched, and nothing is moved, so no stop for the founder.

## 2. What was built

### Database (migration 0073, seed 072)

- `home_projects` gains `cover_file_id` (files, SET NULL) and `last_activity_at` (not null, set from `updated_at` on migration; bumped when an asset is added), with an index for the list order.
- `project_members`: project, person or invited phone (sha256 hash and last four digits only, the 0053 checks), role `editor|commenter|viewer`, status `invited|active|declined|removed|left`, who invited, response and removal times. One live row per person and per number.
- `project_assets`: ten kinds (`file`, `studio_design`, `library_asset`, `redesign_version`, `ai_output`, `plan_version` with optional version and room, `canvas_document`, `video_job`, `board`, `product`), one typed column each and a CHECK that only the column for the kind is set (file, version, output, plan, canvas, video and board must be set; designs, library assets and products go null with SET NULL when the row goes and then read "No longer available"); `source_kind`, `made_with_ai`, server-written `provenance` (8 KB cap), who added it, soft delete. Unique partial indexes make "the same thing twice in one project" return the existing asset. `canvas_document_id` and `video_job_id` have no foreign keys (G-13, G-18).
- `ai_file_is_owned_by_project()` also counts a live `project_assets.file_id`, so J-15 never removes a file a project uses. J-15 now deletes removed (soft-deleted) file assets before it deletes the file (the reference is RESTRICT).
- Seed 072: `features.project_spine` stored off (on in local and staging by the registry, off in production) and `projects.max_members` = 8 (a target set at build, not a measured figure).

### API

- `projectAccess(runner, userId, projectId, need)` in `apps/api/src/modules/projects/project-access.ts` (the new `modules/projects/` that 13_BACKEND section 3 proposes): needs `view|comment|edit|owner`, roles owner, editor, commenter, viewer; anything else, including a deleted account, is 404 `PROJECT_NOT_FOUND`. `PROJECT_ROUTE_NEEDS` lists every route; a test fails when one is missing.
- The 13 older home-project routes load through `projectAccess(..., 'owner', { missing: 'NOT_FOUND' })`: owners see no change, members still get 404 there. One deliberate widening: `GET /home-projects/{id}/steps` takes `view`, so a member sees the checklist (writes stay the owner's).
- New routes (API_PLAN section 3): `GET, POST /home-projects/{id}/assets`, `PATCH, DELETE /home-projects/{id}/assets/{assetId}`, `GET, POST /home-projects/{id}/members`, `PATCH, DELETE /home-projects/{id}/members/{memberId}`, `POST /me/project-invites/{id}/accept|decline`, plus `GET /me/projects` (own, member and invited projects; an open invitation shows no project name), `GET /me/library` (all assets the member can view, by kind, source, Made with AI, project) and `POST /collections/items/{id}/save-to-project`. Buckets `projects.assets.list` (120 a minute), `projects.assets.write` (60), `projects.members.invite` (20), `projects.members.write` (60), targets. Creates need an Idempotency-Key. Errors `PROJECT_NOT_FOUND`, `ASSET_KIND_MISMATCH` (canvas and video until G-13 and G-18; a plan version above the current), `MEMBER_LIMIT_REACHED`.
- Access policy: the shared `MEMBER_READ` and `MEMBER_WRITE` in `apps/api/src/common/access/policies.ts` (TD-08), used by the new routes only. **Deviation recorded**: API_PLAN marks the asset and invite routes "HOMEOWNER +web"; they use role `any`, because professionals reach projects only as members (an editor who is a professional must be able to add assets); the project role is decided by `projectAccess`, never the account role.
- Rights on use (task 8): `apps/api/src/modules/projects/project-rights.ts`. `snapshotRights` copies the licence terms (type, display, commercial, edit, AI features, attribution, expiry) into the asset's provenance when a licensed design or library asset is added; `mayUse(runner, designId, 'display'|'ai'|'export')` re-reads the live licence through `library_designs_eligible` for any later AI or export use (G-11 onward call it). A design whose licence or asset no longer allows display reads "No longer available" in lists, with no picture and no credit; the snapshot stays.
- Provenance and `made_with_ai` are never read from a request body (the strict schemas refuse them, 400).
- Notifications (PROPOSED copy, group `messages`, first names only, never the project name): NTF-86 invited, NTF-87 joined (to the owner), NTF-88 removed. Audit rows: `project_asset.add`, `project_asset.remove`, `project_member.invite`, `.role_change`, `.remove`, `.leave`, `.accept`, `.decline`. Server events `project_asset_added`, `project_member_invited` (ids and enums only, never forwarded).

### Worker

- J-10 (`apps/worker/src/jobs/deletion.ts`): before boards, deletes the assets and members of the person's own projects, the person's memberships of other projects and the invitations they made, and the assets they added to other people's projects. The deletion diff seeds all three new person columns.
- **J-55** `project-spine-backfill` (hourly on the maintenance queue, `apps/worker/src/content/project-spine-backfill.ts`): links, never moves. Only while `features.project_spine` is on. Every live plan becomes a `plan_version` asset in its own project; each live room design's current version and each live board become assets in the owner's "My designs" project (made on first need, found again by that name). Idempotent; a second run links nothing. Backfill counts on local data: not run against the founder's data (no staging run was asked for); the test fixture links 1 plan, 1 design and 1 board and creates 1 project.

### Web (behind `features.web_member_shell` and `features.project_spine`)

- `/projects`: cards with the cover (or the project icon), name, last activity, item count, role; an invitation card with Accept and Decline. `/projects/[id]`: assets grid with kind chips from the counts, Remove for owner and editors, People with roles (owner invites by phone and role, removes; a member sees Leave), and the checklist steps. `/library`: every asset, kind chips, source select and a Made with AI toggle, kept in the address. Empty, loading, error and "not available" states. With the spine off, the G-03 pages are unchanged.
- Pictures: library and Collections designs draw through the public image route; private files (uploads, room versions, AI images) show their kind's icon, because no signed member image route exists for the shell yet (gap below).
- Collections design page: "Save to project" beside Save, with a picker of the projects the member can edit; boards are unchanged.
- No "Open in Studio", "Send to Canvas" or "Animate" anywhere (G-12, G-13, G-18).

### Phone (behind `features.project_spine`)

- Projects and Library rows on Home (homeowner) and in Account; the five tabs are unchanged. HP-01 `home-projects`, HP-02 `home-projects/[id]` (assets with kind chips and a People section with roles and Leave), HP-03 `library` (kinds and Made with AI). `plans/project/[id]` stays and redirects to HP-02 while the spine is on. "Save to project" on the design screen (COL-05) with a project sheet. Contracts `ScreenId` accepts `HP`.

## 3. Tests and results

- `@tatva/db`: `project-spine-schema.test.ts` 17 passed (parity of the three tables, the ten kinds, a case per kind for the exactly-one CHECK, the unique link, RESTRICT on files, member checks, seed values). `migrator.test.ts`: settings 129 and migration 0073 pass; the one failure is the known pre-existing "TB-2 seed 020" never-says line.
- `@tatva/api`: `project-access.e2e.test.ts` 13 passed (route table, switch, access matrix for owner, editor, commenter, viewer, stranger and a deleted account over every new route, assets CRUD, idempotent save from Collections with replay, rights snapshot and re-check after the asset stops being shown, a Studio version and a plan in the same project, library filters, invitation by phone attaching on sign-in, limit, leave, removal, notices, audit, decline). Route coverage, rate-limit coverage (prefixes added), event coverage, `home-projects`, `collections`, `collections-rights`, `deletion`, `admin-audit-coverage`, `notifications-matrix`: pass. `plans-sharing` route table fails on main already (three spatial routes not in `PLAN_ROUTE_NEEDS`), not G-10.
- `@tatva/worker`: `project-spine.test.ts` 5 passed (off does nothing, links without moving, idempotent, a hand-moved board is not relinked, J-15 guard). `deletion-diff`: every G-10 column seeded and erased; the one failure is the known pre-existing `spatial_captures.updated_by_user_id`.
- `@tatva/contracts`: all pass (OpenAPI paths 293, flag owners 34).
- `@tatva/web`: `spine.test.tsx` 10 passed; typecheck clean.
- `@tatva/mobile`: `projects/spine.test.tsx` passes; collections and screen-id suites pass; typecheck and lint clean. One consent screen test (A-18) failed once under the full parallel run and passes on its own.
- The account deletion API e2e (`apps/api/test/deletion.e2e.test.ts`) covers the request and grace period only; J-10 itself runs in the worker, so the "every new row removed" proof is the worker deletion diff (prompt task asked to update all three; the API file needed no change and is unchanged).
- Web end-to-end: `e2e/project-spine.spec.ts` (runs with `SPINE_E2E=on`, which turns the shell and the spine on in the stub only for this run) 5 passed: the three pages render, have no serious or critical axe findings, have no sideways scroll at 375, 768 and 1280 px; the project shows kinds, people, roles and steps with no placeholder actions; the library's Made with AI filter works and stays in the address.
- Screenshots: `docs/projects/G-10-shots/` (`projects`, `project`, `library` at 375, 768 and 1280 px), from the production build against the stub (pictures are the kind icons; the stub has no images for these).
- Not run: the full `pnpm check` (one at a time rule; suites run per package instead). Storage-bound suites were not needed.

## 4. Gaps and decisions left

- **Built on the web (26 Nov 2026, gap pass):** private pictures (uploads, room versions, AI images) show in the web spine through `GET /home-projects/{id}/assets/{assetId}/image` (302 to a two-minute signed link, project access checked on every read, 404 with no address for anyone not on the project, the file's own serving rules kept, an AI image still being checked shown only to its owner). The phone still shows the kind's icon. Test: `apps/api/test/project-pictures.e2e.test.ts`.
- **Built (26 Nov 2026, gap pass):** "Make cover" on a picture asset (`POST /home-projects/{id}/assets/{assetId}/cover`, owner or editor, audited `project.cover_set`, rate limited); the cover is read through `GET /home-projects/{id}/cover/image` and is cleared when its asset is removed. Web only; the phone has no Make cover yet. Test: `apps/api/test/project-pictures.e2e.test.ts`.
- **People list**: the new People section lists `project_members` only; the older `GET /home-projects/{id}/people` (plan members) is unchanged and is still what the spine-off phone screen shows.
- **Backfill on real data**: J-55 has not run against staging or the founder's data (no deploy). Counts will be in the worker log line `project spine backfill completed` once the switch is on somewhere.
- **API_PLAN deviation**: asset and invite routes use role `any` instead of "HOMEOWNER", for the reason in section 2.
- **Founder phone walk** not done (needs a build the founder asks for).
- Pre-existing failures seen on `main`, not from G-10: db "TB-2 seed 020" never-says; worker deletion diff `spatial_captures.updated_by_user_id`; `plans-sharing` route table (three spatial routes); web token lint (2 raw colours in `studio.module.css`); lint errors in `collections.service.ts` (two unused imports and one assertion, from G-07 and G-08).

## 5. Founder phone walk (after a build the founder asks for)

iPhone (TestFlight) and the low-end Android phone, with `features.project_spine` on (it is on in local and staging; production keeps it off):
1. Open Home and tap **Projects**. Check your projects are listed.
2. Open a project. Check its items show (plans, room versions, boards, saved designs) and the **People** section lists the people and their roles.
3. Go to Ideas, Collections, open a design, tap **Save to project** and pick this project. Check it says "Saved to ...".
4. Go back to the project. Check the design is there.
5. Open **Library** (Home or Account) and tap **Made with AI**. Check only AI items show.

## 6. One membership model and the professional role (Scenario 2 W0.03, 29 Nov 2026)

`home_projects` is the one spine (Scenario 2 decision). What W0.03 changed:

- **One membership.** A person added to a project (`project_members`) opens:
  - every plan in it (`planAccess` reads the plan's project membership first);
  - its canvases;
  - its brief (`GET /home-projects/:id` takes `view`);
  - the jobs linked to it (`GET /home-projects/:id/jobs`).
- **`plan_members` is a fallback during the migration.** Its rows are kept and read only when they give a wider role than the project does, so it never grants more than before. Each time it decides the role, the API logs `plan_members fallback decided the role on plan <id>`. When the log shows no hits, a later cleanup can retire it.
- **People and Members show the same people.** `GET /home-projects/:id/people` reads `project_members` and merges plan invitees in during the migration.
- **The `professional` role** (migration 0091):
  - It can view, comment and edit assets.
  - It has the new `job` need: add and tick project steps, and the job records linked to the project.
  - It can never manage members, rename, archive or delete.
  - On a plan it acts as plan `editor`; on a canvas, as canvas `editor`.
  - The invite sheet explains it in one line.
- **Jobs carry `home_project_id`.**
  - The key is ON DELETE SET NULL, so account erasure still deletes the homeowner's projects and keeps the job.
  - `POST /conversations/:id/projects` takes `home_project_id`. A project owned by another homeowner gets 409 PROJECT_MISMATCH.
  - The job is required to name a project once `projects.job_home_project` is on (seed 096, stored off).
- **The backfill** is the worker job `project-job-backfill`, with mode `ops.project_job_backfill`: off, dry_run (the stored value) or live.
  - It links a job only when exactly one live project of the homeowner holds a plan or board shared in the job's conversation, or the job's room design (view `project_job_home_candidates`).
  - It lists the rest for staff at console `/projects/home-links`, where staff link a job with a reason and the link is audited.
- **Pinned links.**
  - `project_assets.pinned` with a CHECK: a pinned plan link names `plan_version` and a pinned design link names `design_version`.
  - The new kind `design_version` uses `design_project_id` plus `design_version`, because `design_versions` has a composite key.
  - `design_projects.home_project_id` links room designs to the spine.
- **New canvases always belong to a project.** `home_project_id` is required on `POST /canvas/documents`, and the web picker has no "no project" choice.
- **Integrity report** (`@tatva/db` `runSpineIntegrityReport`, console `GET /admin/projects/integrity`, and logged after each backfill run). It counts:
  - jobs that are linked, erased, ambiguous, unlinked and unexplained;
  - canvases and plans with no project;
  - pinned assets with no version.
- **`video_job` stays an asset kind.** The staging row count could not be taken from the build machine; it is left to a later cleanup.

