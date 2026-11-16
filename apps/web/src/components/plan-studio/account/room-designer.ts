import {
  CreateRoomLinkResult,
  PlanRoomLink,
  PlanRoomLinkList,
  RoomLinkDifferences,
} from '@tatva/contracts';
import { memberFetch, type MemberResult } from '../../../lib/member-api';

/**
 * EC-012 stage 1 = DS-037, web side: open one room of an account plan in the room designer. The
 * server copies the room (from the last version saved to the account) into a new room design that
 * the phone app opens like any other, and keeps a link so either side can show what changed. Nothing
 * is copied across later: the person reads the differences and marks them reviewed.
 */
type Fetcher = typeof fetch;

export const ROOM_DESIGNER_COPY = {
  open: 'Open in room designer',
  opening: 'Opening…',
  saveFirst: 'Save this plan to your account first',
  signedOutCaption:
    'The room designer is in the Tatva app on your phone. Save this plan to your account, then open a room there.',
  offCaption:
    'The room designer is in the Tatva app on your phone. Opening a room from this plan needs signing in on the web, which is not switched on here.',
  openCaption:
    'Makes a copy of this room, as last saved to your account, in the room designer on your phone. The plan and the room stay linked: you will see what changes on either side.',
  linked:
    'This room is in your room designer, named after the plan and the room. Open the Tatva app on your phone, then Design.',
  inStep: 'The plan and the room designer agree.',
  changedSince: 'Something changed since you last looked.',
  changedTitle: 'What is different',
  check: 'Check for changes',
  checking: 'Checking…',
  reviewed: 'Mark as reviewed',
  roomGone: 'This room is no longer in the plan, so there is nothing to compare.',
  errors: {
    ROOM_NOT_PROJECTABLE: 'This room cannot be opened in the room designer yet.',
    DESIGN_LIMIT_REACHED:
      'You have reached the number of room designs an account can hold. Delete one on your phone, then try again.',
    NOT_FOUND:
      'This room is not in the copy saved to your account yet. Wait for "Saved to your account", then try again.',
    DESIGN_VERSION_CONFLICT: 'Something changed while you were reading. Check for changes again.',
    NETWORK: 'Could not reach Tatva. Check your connection and try again.',
    fallback: 'That did not work. Try again in a moment.',
  },
} as const;

export function roomDesignerError(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  const e = ROOM_DESIGNER_COPY.errors;
  if (r.code === 'ROOM_NOT_PROJECTABLE') {
    const why = typeof r.details.message === 'string' ? r.details.message : null;
    return why ? `${e.ROOM_NOT_PROJECTABLE} ${why}` : e.ROOM_NOT_PROJECTABLE;
  }
  if (r.code in e) return e[r.code as keyof typeof e];
  return e.fallback;
}

export const listRoomLinks = (planId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/room-links`, PlanRoomLinkList, {}, fetcher);

export const openRoomInDesigner = (planId: string, roomId: string, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/rooms/${encodeURIComponent(roomId)}/design-project`,
    CreateRoomLinkResult,
    { method: 'POST' },
    fetcher,
  );

export const roomLinkDifferences = (planId: string, linkId: string, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/room-links/${linkId}/differences`,
    RoomLinkDifferences,
    {},
    fetcher,
  );

export const reviewRoomLink = (
  planId: string,
  linkId: string,
  versions: { plan_version: number; design_version: number },
  fetcher?: Fetcher,
) =>
  memberFetch(
    `/plans/${planId}/room-links/${linkId}/reviewed`,
    PlanRoomLink,
    { method: 'POST', body: versions },
    fetcher,
  );
