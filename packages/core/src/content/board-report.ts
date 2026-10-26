/**
 * MB-6 board reports (prompt 07 section 5.6, 21/10 section 13): a member may report a board only
 * when it is shared into a conversation the member belongs to, the share is live, and the member
 * is not the owner. Any other case answers 404 (the board is not visible to them), except the
 * owner, who gets the usual self-target refusal.
 */

export interface BoardReportFacts {
  viewerUserId: string;
  ownerUserId: string;
  boardDeleted: boolean;
  /** Live (not revoked) conversation shares of the board, with that conversation's members. */
  liveShares: { conversationId: string; memberUserIds: string[] }[];
}

export type BoardReportVerdict = 'allowed' | 'self' | 'not_visible';

export function canReportBoard(facts: BoardReportFacts): BoardReportVerdict {
  if (facts.boardDeleted) return 'not_visible';
  if (facts.viewerUserId === facts.ownerUserId) return 'self';
  const sharedWithViewer = facts.liveShares.some((s) =>
    s.memberUserIds.includes(facts.viewerUserId),
  );
  return sharedWithViewer ? 'allowed' : 'not_visible';
}
