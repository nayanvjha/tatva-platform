import { professionalPublicSql } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';

/**
 * A member the caller may block or report (D-P10-27, D-P10-28, SRS rules 3 and 15): someone they share a conversation with,
 * either side, or the owner of a public professional profile. `target` is a user id column.
 */
export function visibleTo(me: string, target: SQL): SQL {
  return sql`(EXISTS (SELECT 1 FROM conversations vc
                        JOIN professionals vp ON vp.id = vc.professional_id
                       WHERE (vc.homeowner_user_id = ${me} AND vp.user_id = ${target})
                          OR (vc.homeowner_user_id = ${target} AND vp.user_id = ${me}))
           OR EXISTS (SELECT 1 FROM professionals pr2 JOIN users u2 ON u2.id = pr2.user_id
                       WHERE pr2.user_id = ${target}
                         AND ${sql.raw(professionalPublicSql('pr2', 'u2'))}))`;
}
