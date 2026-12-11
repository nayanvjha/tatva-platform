import { Logger } from '@nestjs/common';
import type { PlanFinding, PlanRole, PlanStatusStep, ProjectRole } from '@tatva/contracts';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';

/**
 * BF-140 running DS-059: the one permission check every plan route loads a plan through. It returns
 * the plan (with its current version) and the caller's role, or throws NOT_FOUND: a plan a person
 * cannot use is answered as missing, never as forbidden, so its existence is not revealed.
 *
 * Roles (D-DS row, REVIEW):
 * - owner: everything;
 * - editor: read every version, save new versions, restore as a new version, comment; never delete,
 *   rename, share, invite, export sheets or make alternatives;
 * - commenter: read every version and comment;
 * - viewer: read the current version and the version list.
 */
export type PlanNeed = 'read' | 'history' | 'comment' | 'write' | 'owner';

export const ROLE_CAN: Record<PlanRole, ReadonlySet<PlanNeed>> = {
  owner: new Set(['read', 'history', 'comment', 'write', 'owner']),
  editor: new Set(['read', 'history', 'comment', 'write']),
  commenter: new Set(['read', 'history', 'comment']),
  viewer: new Set(['read']),
};

export function roleCan(role: PlanRole, need: PlanNeed): boolean {
  return ROLE_CAN[role].has(need);
}

export interface PlanHead {
  id: string;
  title: string;
  owner_user_id: string;
  project_id: string | null;
  project_archived: boolean | null;
  current_version: number;
  updated_at: string | Date;
  scene: unknown;
  findings: PlanFinding[] | null;
  errors: number | null;
  warnings: number | null;
  status: PlanStatusStep | null;
}

export interface PlanAccess {
  plan: PlanHead;
  role: PlanRole;
}

/**
 * W0.03: a project role read as a plan role. The project's professional and editors save versions
 * (plan `editor`); commenters and viewers keep their plan meaning. The project owner who is not the
 * plan's owner (none should exist: a project's plans are its owner's) is an editor, never the owner.
 */
const FROM_PROJECT: Record<ProjectRole, PlanRole> = {
  owner: 'editor',
  professional: 'editor',
  editor: 'editor',
  commenter: 'commenter',
  viewer: 'viewer',
};
const PLAN_RANK: Record<PlanRole, number> = { owner: 4, editor: 3, commenter: 2, viewer: 1 };
const log = new Logger('PlanAccess');

/**
 * W0.03: the people who may open plan `p` (a SQL alias with `owner_user_id`, `id` and `project_id`)
 * besides its owner: an active member of the plan's live home project (or its owner), or, during the
 * migration, an active `plan_members` row. For the reads that pick plans outside `planAccess`.
 */
export const planReachable = (p: string, userId: string) => sql`
  (${sql.raw(p)}.owner_user_id = ${userId}
   OR EXISTS (SELECT 1 FROM home_projects hp
               WHERE hp.id = ${sql.raw(p)}.project_id AND hp.deleted_at IS NULL
                 AND (hp.owner_user_id = ${userId}
                      OR EXISTS (SELECT 1 FROM project_members pm
                                  WHERE pm.project_id = hp.id AND pm.user_id = ${userId}
                                    AND pm.status = 'active')))
   OR EXISTS (SELECT 1 FROM plan_members m
               WHERE m.plan_id = ${sql.raw(p)}.id AND m.user_id = ${userId} AND m.status = 'active'))`;

/**
 * Loads plan `planId` for `userId` if their role meets `need`. `lock` takes `FOR UPDATE` on the plan
 * row (saves, restores and member or link counts). A deleted plan, a plan with no version, a plan the
 * person is not on, and a role below `need` are all NOT_FOUND.
 *
 * W0.03: the role comes from the plan's home project first (`project_members`, through the same
 * table as `projectAccess`), so one project membership opens every plan in it. `plan_members` is read
 * as a fallback during the migration: it never grants more than it granted before, and each time it
 * decides the role a log line says so, so the fallback can be removed once unused. Removing a
 * project member takes their access away at once (no cache).
 */
export async function planAccess(
  runner: Runner,
  userId: string,
  planId: string,
  need: PlanNeed,
  lock = false,
): Promise<PlanAccess> {
  const rows = (await runner.execute(sql`
    SELECT p.id, p.title, p.owner_user_id, p.current_version, p.updated_at, p.project_id,
           (hp.archived_at IS NOT NULL) AS project_archived,
           v.scene, v.findings, v.errors, v.warnings, v.status,
           m.role AS plan_role,
           CASE WHEN hp.id IS NULL THEN NULL
                WHEN hp.owner_user_id = ${userId} THEN 'owner'
                ELSE pm.role END AS project_role
      FROM home_plans p
      LEFT JOIN home_projects hp ON hp.id = p.project_id AND hp.deleted_at IS NULL
      LEFT JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
      LEFT JOIN plan_members m ON m.plan_id = p.id AND m.user_id = ${userId} AND m.status = 'active'
      LEFT JOIN project_members pm
        ON pm.project_id = hp.id AND pm.user_id = ${userId} AND pm.status = 'active'
     WHERE p.id = ${planId} AND p.deleted_at IS NULL
       AND (p.owner_user_id = ${userId} OR m.id IS NOT NULL OR pm.id IS NOT NULL
            OR hp.owner_user_id = ${userId})
     ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as (PlanHead & {
    plan_role: PlanRole | null;
    project_role: ProjectRole | null;
  })[];
  const row = rows[0];
  if (!row || row.current_version < 1) throw new ApiError('NOT_FOUND');
  const { plan_role: planRole, project_role: projectRole, ...plan } = row;
  let role: PlanRole;
  if (plan.owner_user_id === userId) role = 'owner';
  else {
    const fromProject = projectRole ? FROM_PROJECT[projectRole] : null;
    if (fromProject && (!planRole || PLAN_RANK[fromProject] >= PLAN_RANK[planRole]))
      role = fromProject;
    else {
      role = planRole!;
      log.log(`plan_members fallback decided the role on plan ${planId}`);
    }
  }
  if (!roleCan(role, need)) throw new ApiError('NOT_FOUND');
  return { plan, role };
}

/**
 * Every route of the plans controllers and the need it checks (DS-059 item 2). `none` routes read no
 * stored plan; `token` is the link holder's read (its own one-answer check in `PlanSharesService`);
 * `participant` is a conversation participant's read (DS-061, `PlanSendService`); `invitee` and
 * `member` are the invitee's own invitation and a member leaving. A unit test fails when a route is
 * added without a row here.
 */
export const PLAN_ROUTE_NEEDS: Record<
  string,
  PlanNeed | 'none' | 'token' | 'participant' | 'invitee' | 'owner_or_self'
> = {
  // EC-012 (DS-037): room links between a plan room and a room design. Owner only: the room links
  // service reads `owner_user_id` itself, so a member of the plan gets 404.
  'POST /plans/:id/rooms/:roomId/design-project': 'owner',
  'GET /plans/:id/room-links': 'owner',
  'GET /plans/:id/room-links/:linkId/differences': 'owner',
  'POST /plans/:id/room-links/:linkId/reviewed': 'owner',
  'POST /plans/:id/room-links/:linkId/apply-room-changes': 'owner',
  'DELETE /plans/:id/room-links/:linkId': 'owner',
  // BF-131 (DS-058): the estimate reads the plan through the quantities path, so it needs what the
  // quantities need; vendor quote links are the owner's only (the quotes service reads
  // `owner_user_id` itself, so a member of the plan gets 404).
  'GET /plans/:id/estimate': 'read',
  'GET /plans/:id/quotes': 'owner',
  'GET /plans/:id/quotes/compare': 'owner',
  'POST /plans/:id/quotes': 'owner',
  'DELETE /plans/:id/quotes/:linkId': 'owner',
  'POST /plans/:id/quotes/:linkId/accept': 'owner',
  'POST /plans/:id/quotes/:linkId/withdraw-acceptance': 'owner',
  'GET /plans/status': 'none',
  'GET /plans/ai/status': 'none',
  'POST /plans/brief/read': 'none',
  'POST /plans/interpret': 'none',
  'POST /plans/generate': 'none',
  'GET /plans': 'none',
  'POST /plans': 'none',
  'GET /plans/shared-with-me': 'none',
  'GET /plans/shared/:token': 'token',
  'GET /plans/by-conversation/:conversationId/:planId': 'participant',
  'POST /plan-invites/:memberId/accept': 'invitee',
  'POST /plan-invites/:memberId/decline': 'invitee',
  'GET /plans/compare': 'owner',
  'GET /plans/:id': 'read',
  'GET /plans/:id/versions': 'read',
  'GET /plans/:id/versions/:version': 'history',
  'GET /plans/:id/compare': 'history',
  'POST /plans/:id/versions/:version/restore': 'write',
  'POST /plans/:id/alternatives': 'owner',
  // A viewer reads the current version's quantities only; `?version=` needs `history`.
  'GET /plans/:id/boq': 'read',
  'GET /plans/:id/boq.csv': 'read',
  // Scenario 2 W2.08: the finish schedule of a version; another version than the current needs
  // `history` (checked in the service, as the BOQ's `?version=`).
  'GET /plans/:id/versions/:version/finish-schedule': 'read',
  // Scenario 2 W2.05: a wall elevation of a version, computed on read; another version than the
  // current needs `history` (checked by the version read it uses).
  'GET /plans/:id/versions/:version/views/elevation': 'read',
  // Scenario 2 W2.06: a section of a version, computed on read (same rule as elevations).
  'GET /plans/:id/versions/:version/views/section': 'read',
  // Scenario 2 W2.07: the reflected ceiling plan of a level, computed on read (same rule).
  'GET /plans/:id/versions/:version/views/rcp': 'read',
  // BF-141 / DS-053: the validation report, as the plan; `?version=` needs `history`.
  'GET /plans/:id/report': 'read',
  // BF-141 / DS-054: review requests are the owner's; reviewers use `/plan-reviews` (their own grant).
  'GET /plans/:id/review-candidates': 'owner',
  'POST /plans/:id/reviews': 'owner',
  'GET /plans/:id/reviews': 'owner',
  'GET /plans/:id/reviews/:reviewId': 'owner',
  'POST /plans/:id/reviews/:reviewId/withdraw': 'owner',
  'POST /plans/:id/reviews/:reviewId/remove': 'owner',
  // BF-141 / DS-055: site visits and the owner's half of execution approval.
  'POST /plans/:id/site-visits': 'owner',
  'GET /plans/:id/site-visits': 'owner',
  'POST /plans/:id/site-visits/:visitId/withdraw': 'owner',
  'GET /plans/:id/execution-approval': 'owner',
  'POST /plans/:id/execution-approval/approve': 'owner',
  'POST /plans/:id/execution-approval/withdraw': 'owner',
  'POST /plans/:id/assistant/turn': 'write',
  'POST /plans/:id/explain': 'read',
  // SI-002, SI-003, SI-006, SI-008 (spatial intelligence): as their services check (W0.01 table fix).
  // Scenario 2 W1.07: the plan's kept locks (the service checks the owner or the lock's author).
  // Scenario 2 W1.09: drawing issues (the plan owner issues; readers read).
  'POST /plans/:id/issues': 'owner',
  'GET /plans/:id/issues': 'read',
  'GET /plans/:id/issues/:issueId': 'read',
  'POST /plans/:id/issues/:issueId/retry': 'owner',
  // Scenario 2 W1.08: named checkpoints.
  'POST /plans/:id/checkpoints': 'write',
  'GET /plans/:id/checkpoints': 'history',
  'GET /plans/:id/locks': 'read',
  'POST /plans/:id/locks': 'write',
  'DELETE /plans/:id/locks/:lockId': 'write',
  'GET /plans/:id/spatial-index': 'read',
  'POST /plans/:id/spatial-explain': 'read',
  'GET /plans/:id/spatial-capture': 'read',
  'PUT /plans/:id/spatial-capture': 'write',
  'POST /plans/:id/exports/spatial-snapshot': 'owner',
  'POST /plans/:id/exports/sheets': 'owner',
  // W2.10: loads with read, then refuses a viewer or commenter with 403 (write needed).
  'POST /plans/:id/exports/a3-set': 'write',
  // AHS-P03.5: piece exports load with read; a step_draft refuses a viewer with 403.
  'POST /plans/:id/exports/part': 'read',
  // W3.01: specification lines. Reads with read; writes load with read and refuse a viewer or
  // commenter with 403 (write needed), as the A3 set does.
  'GET /plans/:id/specification': 'read',
  'GET /plans/:id/specification.csv': 'read',
  'GET /plans/:id/specification/options': 'read',
  'PUT /plans/:id/specification/lines/:lineId': 'write',
  'DELETE /plans/:id/specification/lines/:lineId': 'write',
  // W3.02: samples and the lock rule (writers; the decision is the approvals route).
  'POST /plans/:id/specification/lines/:lineId/samples': 'write',
  'PUT /plans/:id/specification/lines/:lineId/samples/:sampleId/record': 'write',
  'POST /plans/:id/specification/lines/:lineId/lock': 'write',
  // W3.03: modular cabinets. Reads with read (an older version needs history); PUT and the schedule
  // load with read and refuse a viewer (403); fill proposes only, so any reader may try it.
  'GET /plans/:id/cabinets': 'read',
  'PUT /plans/:id/cabinets': 'write',
  'POST /plans/:id/cabinets/fill': 'read',
  'GET /plans/:id/cabinets/cut-list.csv': 'read',
  'GET /plans/:id/cabinets/hardware.csv': 'read',
  'POST /plans/:id/exports/cabinet-schedule': 'write',
  // W3.05: wall panels (PUT loads with read and refuses a viewer).
  'GET /plans/:id/panels': 'read',
  'PUT /plans/:id/panels': 'write',
  'GET /plans/:id/panels/:panelId/profile.dxf': 'read',
  // AHS-P02.5: furniture part model (apply loads with read and refuses a viewer).
  'GET /plans/:id/parts': 'read',
  'POST /plans/:id/parts/apply': 'write',
  // AHS-P02.8: the part checks of one version (any reader, nothing written).
  'POST /plans/:id/parts/checks': 'read',
  // AHS-P02.6: approve and reject a stored Tatva AI part proposal (load with read, refuse a viewer).
  'POST /plans/:id/parts/proposals/:pid/approve': 'write',
  'POST /plans/:id/parts/proposals/:pid/reject': 'write',
  // AHS-P02.4: geometry previews. Reads with read (an older version needs history); starting a
  // build loads with read and refuses a viewer (403) unless this piece's own preview already
  // answers it; cancelling loads with read and refuses a viewer (403).
  'POST /plans/:id/geometry-jobs': 'write',
  'GET /plans/:id/geometry-jobs': 'read',
  'GET /plans/:id/geometry-jobs/:jid': 'read',
  'DELETE /plans/:id/geometry-jobs/:jid': 'write',
  'GET /plans/:id/parts/:objectId/preview.glb': 'read',
  // AHS-P02.7: Tatva AI part proposals (load with read, refuse a viewer with 403; the read is
  // the caller's own run only).
  'POST /plans/:id/parts/proposals': 'write',
  'GET /plans/:id/parts/proposals/:pid': 'read',
  'GET /plans/:id/exports/glb': 'read',
  // W2.10: per kind. Sheets and snapshot rows stay owner only (404 to anyone else); an a3_set is
  // read by any reader of the plan and removed by a writer.
  'GET /plans/:id/exports/:exportId': 'read',
  'DELETE /plans/:id/exports/:exportId': 'read',
  'PUT /plans/:id': 'write',
  'DELETE /plans/:id': 'owner',
  'GET /plans/:id/shares': 'owner',
  'POST /plans/:id/shares': 'owner',
  'DELETE /plans/:id/shares/:shareId': 'owner',
  'POST /plans/:id/members': 'owner',
  'PATCH /plans/:id/members/:memberId': 'owner',
  'DELETE /plans/:id/members/:memberId': 'owner_or_self',
  'POST /plans/:id/send': 'owner',
  'GET /plans/:id/threads': 'comment',
  'POST /plans/:id/threads': 'comment',
  'POST /plans/:id/threads/read': 'comment',
  'POST /plans/:id/threads/:threadId/comments': 'comment',
  'POST /plans/:id/threads/:threadId/resolve': 'comment',
  'POST /plans/:id/threads/:threadId/reopen': 'comment',
  'PATCH /plans/:id/comments/:commentId': 'comment',
  'DELETE /plans/:id/comments/:commentId': 'comment',
};
