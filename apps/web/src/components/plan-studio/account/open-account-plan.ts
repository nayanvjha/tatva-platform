import { PlanDetail, type PlanScene } from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';
import { newPlanId, savePlan } from '../store';
import { deviceIdFor, writeLink } from './link';
import { readMember } from './member-client';

export const ACCOUNT_PLAN_MISSING = 'This plan was not found in your account.';

/**
 * DS-010 item 14 (BF-081): opens an account plan in this browser. The account copy is written
 * to the browser store (the design this browser already links to it, or a new one) and linked, so
 * edits are saved in both places. Null when signed out, or when the plan is not the member's.
 */
export async function openAccountPlan(
  serverId: string,
): Promise<{ id: string; scene: PlanScene } | null> {
  const member = await readMember();
  if (member.kind !== 'signed_in') return null;
  const r = await memberFetch(`/plans/${serverId}`, PlanDetail);
  if (!r.ok) return null;
  const id = deviceIdFor(serverId) ?? newPlanId();
  const saved = await savePlan(id, r.data.scene);
  if (!saved.ok) return null;
  writeLink(id, {
    moved_to: serverId,
    project_id: r.data.project_id ?? null,
    version: r.data.current_version,
    user_id: member.me.id,
    // BF-196 item 3: a viewer or commenter gets a view-only editor (nothing is sent back).
    ...(r.data.my_role ? { role: r.data.my_role } : {}),
  });
  return { id, scene: r.data.scene };
}
