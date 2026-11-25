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

(a) **`home_projects` is the right spine**: it is the only one that is a home, owned by a member, already listed as "Projects", with plans inside. (b) **A new `project_members` is needed**: deriving people from `plan_members` cannot share a project that has no plan; plan members stay as they are for plans, and the project's People list shows both (members first). Status set copies `plan_members` including `left`. (c) **Link, never move**: existing design projects and boards get asset rows (`redesign_version`, `board`) in a per-owner "My designs" home project, created only if the owner has none of that name; nothing is updated in place or deleted, and the backfill is idempotent (unique partial indexes) and runs as a worker job only while `features.project_spine` is on, so staging and production data do not change when the migration lands. (d) `owner_user_id ON DELETE RESTRICT` stays; J-10 already deletes the member's home projects, which now also cascades their `project_members` and `project_assets`; J-10 additionally deletes the member's own memberships and the assets they added to other members' projects, so nothing of theirs remains.

### Choice

**Option A** (the D-G-04 default, DECIDED in master plan 8.1). No column is dropped or renamed, the `projects` (0041) pair guard is untouched, and nothing is moved, so no stop for the founder.
