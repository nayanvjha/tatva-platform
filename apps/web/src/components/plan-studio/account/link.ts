import { z } from 'zod';
import { deviceRead, deviceRemove, deviceWrite } from '../store';

/**
 * BF-081 (D-BF-0811, REVIEW): which browser designs have a copy in the member's account. A design
 * opened from the account, or moved to it, is linked: its edits are then saved to the account
 * (DS-010) as well as in this browser. `moved_to` is DS-010's mark on a moved device plan.
 */
export const LINKS_KEY = 'tatva.plans.account-links.v1';
export const OFFER_HIDDEN_PREFIX = 'tatva.plans.account-offer-hidden.v1.';
export const MOVE_ASKED_KEY = 'tatva.plans.move-asked.v1';

const Link = z
  .object({
    /** The account plan id (server). */
    moved_to: z.uuid(),
    project_id: z.uuid().nullable(),
    /** The account version this browser last saw (the next save's `base_version`). */
    version: z.number().int().min(1),
    /** The member it belongs to: another member signing in on this browser does not write here. */
    user_id: z.uuid(),
    /**
     * BF-196 item 3 (D-BF-1964): the member's role when the plan was opened (`my_role`). A viewer
     * or commenter cannot save, so their copy is never sent back. Absent on older links: owner.
     */
    role: z.enum(['owner', 'editor', 'commenter', 'viewer']).optional(),
  })
  .strict();
export type AccountLink = z.infer<typeof Link>;

const Links = z.record(z.string(), Link);

export function readLinks(): Record<string, AccountLink> {
  const parsed = Links.safeParse(deviceRead(LINKS_KEY));
  return parsed.success ? parsed.data : {};
}

export function readLink(planId: string, userId?: string | null): AccountLink | null {
  const link = readLinks()[planId] ?? null;
  if (!link) return null;
  return userId && link.user_id !== userId ? null : link;
}

export function writeLink(planId: string, link: AccountLink): boolean {
  return deviceWrite(LINKS_KEY, { ...readLinks(), [planId]: link });
}

export function removeLink(planId: string): void {
  const all = readLinks();
  delete all[planId];
  if (Object.keys(all).length) deviceWrite(LINKS_KEY, all);
  else deviceRemove(LINKS_KEY);
}

/** The browser design linked to an account plan, if any. */
export function deviceIdFor(serverId: string): string | null {
  for (const [id, l] of Object.entries(readLinks())) if (l.moved_to === serverId) return id;
  return null;
}

/** "Not now" on the account offer hides it for this design (it comes back from the menu). */
export function offerHidden(planId: string): boolean {
  return deviceRead(`${OFFER_HIDDEN_PREFIX}${planId}`) === true;
}

export function hideOffer(planId: string): void {
  deviceWrite(`${OFFER_HIDDEN_PREFIX}${planId}`, true);
}

/** The members already asked to move this browser's designs (the dialog opens once each). */
export function moveAsked(userId: string): boolean {
  const v = deviceRead(MOVE_ASKED_KEY);
  return Array.isArray(v) && v.includes(userId);
}

export function markMoveAsked(userId: string): void {
  const v = deviceRead(MOVE_ASKED_KEY);
  const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  if (!list.includes(userId)) deviceWrite(MOVE_ASKED_KEY, [...list, userId]);
}

/** BF-196 item 3: the role on a linked plan that may look (and comment) but not change it. */
export function viewOnlyRole(link: AccountLink | null): 'viewer' | 'commenter' | null {
  return link?.role === 'viewer' || link?.role === 'commenter' ? link.role : null;
}

/** BF-196 item 3: the line shown on a plan someone shared with a viewer or a commenter. */
export const VIEW_ONLY_COPY = {
  commenter: 'You can view and comment on this plan. Only the owner can change it.',
  viewer: 'You can view this plan. Only the owner can change it.',
  status: 'View only',
} as const;
