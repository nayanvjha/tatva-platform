import type { PlanFinding, PlanRole, PlanStatusStep } from '@tatva/contracts';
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
 * Loads plan `planId` for `userId` if their role meets `need`. `lock` takes `FOR UPDATE` on the plan
 * row (saves, restores and member or link counts). A deleted plan, a plan with no version, a plan the
 * person is not on, and a role below `need` are all NOT_FOUND.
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
           CASE WHEN p.owner_user_id = ${userId} THEN 'owner' ELSE m.role END AS role
      FROM home_plans p
      LEFT JOIN home_projects hp ON hp.id = p.project_id
      LEFT JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
      LEFT JOIN plan_members m ON m.plan_id = p.id AND m.user_id = ${userId} AND m.status = 'active'
     WHERE p.id = ${planId} AND p.deleted_at IS NULL
       AND (p.owner_user_id = ${userId} OR m.id IS NOT NULL)
     ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as (PlanHead & { role: PlanRole })[];
  const row = rows[0];
  if (!row || row.current_version < 1 || !roleCan(row.role, need)) throw new ApiError('NOT_FOUND');
  const { role, ...plan } = row;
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
  // BF-141 / DS-053: the validation report, as the plan; `?version=` needs `history`.
  'GET /plans/:id/report': 'read',
  // SI-002/003/006/008: the Spatial Intelligence routes, at the need each service checks.
  'GET /plans/:id/spatial-index': 'read',
  'POST /plans/:id/spatial-explain': 'read',
  'GET /plans/:id/spatial-capture': 'read',
  'PUT /plans/:id/spatial-capture': 'write',
  'POST /plans/:id/exports/spatial-snapshot': 'owner',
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
  'GET /plans/:id/spatial-index': 'read',
  'POST /plans/:id/spatial-explain': 'read',
  'GET /plans/:id/spatial-capture': 'read',
  'PUT /plans/:id/spatial-capture': 'write',
  'POST /plans/:id/exports/spatial-snapshot': 'owner',
  'POST /plans/:id/exports/sheets': 'owner',
  'GET /plans/:id/exports/:exportId': 'owner',
  'DELETE /plans/:id/exports/:exportId': 'owner',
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
