import { PlanVersionDetail } from './plan';
import { LOCKS_MAX, Lock, LockKind } from './plan-requirements';
import { z } from './zod';

/**
 * Scenario 2 W1.07: plan locks kept by the server. The `Lock` body is BF-070's; the server stamps
 * who added it. Every server path that writes a plan version checks the current locks first and
 * answers 409 `PLAN_LOCKED` with the breaches; a site visit is never refused (its breaches are
 * audited). Tatva AI never adds or removes a lock: only a person's own action does.
 */

/** One lock as people see it: the lock and who added it ("You", a first name, "Former member"). */
export const PlanLockView = z
  .object({
    lock: Lock,
    added_by: z.string().max(120),
    /** True when the signed-in person may stop keeping it (the owner, or the editor who added it). */
    can_remove: z.boolean(),
    added_at: z.string(),
  })
  .strict();
export type PlanLockView = z.infer<typeof PlanLockView>;

export const PlanLockList = z.object({ items: z.array(PlanLockView).max(LOCKS_MAX) }).strict();
export type PlanLockList = z.infer<typeof PlanLockList>;

/** One broken lock in a refused save (`details.breaches` of 409 PLAN_LOCKED). */
export const PlanLockBreach = z
  .object({
    lock_id: z.string(),
    kind: LockKind,
    /** The plain sentence, e.g. "This would move the Pooja room, which you asked to keep." */
    message: z.string(),
  })
  .strict();
export type PlanLockBreach = z.infer<typeof PlanLockBreach>;

/** `GET /plans/{id}/versions/{version}`: the version with the locks stored when it was written. */
export const PlanVersionDetailWithLocks = PlanVersionDetail.extend({
  locks: z.array(Lock).max(LOCKS_MAX),
}).strict();
export type PlanVersionDetailWithLocks = z.infer<typeof PlanVersionDetailWithLocks>;
