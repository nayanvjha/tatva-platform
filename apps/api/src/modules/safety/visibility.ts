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

/**
 * The other person in one of the caller's conversations, as `user_id` (D-P10-55); no row when
 * the caller is not a participant, so it reads as not found.
 */
export function otherParticipant(me: string, conversationId: string): SQL {
  return sql`SELECT CASE WHEN c.homeowner_user_id = ${me} THEN pr.user_id ELSE c.homeowner_user_id END
                    AS user_id
               FROM conversations c JOIN professionals pr ON pr.id = c.professional_id
              WHERE c.id = ${conversationId}
                AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})`;
}
