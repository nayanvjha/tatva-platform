/**
 * The both-ways block check as SQL text (SRS §21.3 rule 6, 07 `app_blocked_between()` line 2902).
 * The repo has no row-level security, so this is not a SECURITY DEFINER function: services read
 * `blocks` only through this check or through the caller's own rows (D-P10-03, D-P10-04). The
 * answer never says who blocked whom.
 *
 * Each argument is a column reference (`alias.column`) or a positional parameter (`$1`); both are
 * checked so the text can be spliced into a query safely. Two EXISTS rather than one with an OR
 * inside, so each half is an index lookup (the primary key, then `blocks_blocked_idx`).
 */

const OPERAND = /^(?:(?:[a-z_][a-z0-9_]{0,30}\.)?[a-z_][a-z0-9_]{0,40}|\$[1-9][0-9]?)$/;

function operand(value: string): string {
  if (!OPERAND.test(value)) throw new Error(`blocks: bad SQL operand ${JSON.stringify(value)}`);
  return value;
}

/** True when either user has blocked the other. */
export function blockedBetweenSql(left: string, right: string): string {
  const a = operand(left);
  const b = operand(right);
  return `(EXISTS (SELECT 1 FROM blocks blk_a
                  WHERE blk_a.blocker_user_id = ${a} AND blk_a.blocked_user_id = ${b})
    OR EXISTS (SELECT 1 FROM blocks blk_b
               WHERE blk_b.blocker_user_id = ${b} AND blk_b.blocked_user_id = ${a}))`;
}

/** True when neither user has blocked the other. */
export function notBlockedSql(left: string, right: string): string {
  return `(NOT ${blockedBetweenSql(left, right)})`;
}
