import type { Sql } from 'postgres';

/**
 * The one condition a plan export job reads a plan under: the requester still reaches it as its
 * owner, an active plan member, or the owner or an active member of its project. Needs the plan
 * as `p` and its live project as `hp` (`LEFT JOIN home_projects hp ON hp.id = p.project_id AND
 * hp.deleted_at IS NULL`). Used by the A3 set, the cabinet schedule and the piece exports.
 */
export const planReachableBy = (sql: Sql, me: string) => sql`(p.owner_user_id = ${me}
  OR EXISTS (SELECT 1 FROM plan_members m
              WHERE m.plan_id = p.id AND m.user_id = ${me} AND m.status = 'active')
  OR hp.owner_user_id = ${me}
  OR EXISTS (SELECT 1 FROM project_members pm
              WHERE pm.project_id = hp.id AND pm.user_id = ${me} AND pm.status = 'active'))`;
