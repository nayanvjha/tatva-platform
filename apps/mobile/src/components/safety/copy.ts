/**
 * Safety copy (P10), exact from the main sheets (tatva-trust-safety A-22, tatva-account Blocked
 * people) and the frames file `phases/.p10-design-frames.txt`. Lines the sheets mark PROPOSED,
 * and lines no frame draws, are marked PROPOSED here. Reason labels and titles come from
 * `@tatva/core` (`REPORT_REASONS`, `reportTitle`) so the app and the API agree.
 */

export const SHEET = {
  chooseTitle: 'Block or report',
  reportRow: (first: string) => `Report ${first}`,
  reportRowHelp: 'Tell Tatva about a problem',
  blockRow: (first: string) => `Block ${first}`,
  blockRowHelp: 'Stop messages between you',
  blockedRow: 'Blocked',
  blockedRowHelp: 'Manage in Account, Blocked people', // PROPOSED
  legend: "What's the problem?", // PROPOSED
  chooseReason: 'Choose a reason.',
  note: 'Anything else we should know?',
  noteOptional: 'Optional',
  noteRequired: 'Add a few words about what happened.', // PROPOSED: no frame draws it
  noteLimit: '1,000 characters is the limit.', // PROPOSED
  staffMayRead: 'Our team may read the reported messages to review this.', // PROPOSED
  promise: "The person won't know who reported them.",
  alsoBlock: (first: string) => `Also block ${first}`, // PROPOSED: SRS rule 14, no frame
  send: 'Send report',
  sending: 'Sending',
  cancel: 'Cancel',
  close: 'Close',
  blockTitle: (first: string) => `Block ${first}?`,
  blockLines: (first: string) => [
    "You won't be able to message each other.",
    'Your conversation stays readable but closed.',
    "You won't see each other in Discover.",
    `${first} won't be told.`,
  ],
  block: 'Block',
  blockA11y: (first: string) => `Block ${first}`,
  blocking: 'Blocking',
  alreadyTitle: "You've already reported this.",
  alreadyBody: 'Our team is reviewing it.',
  goneTitle: 'This is no longer available.',
  reportLimitTitle: "You've sent several reports today.",
  reportLimitReason: 'You can send this tomorrow.', // PROPOSED
  blockLimitTitle: "You've blocked several people today.",
  blockLimitReason: 'You can block again tomorrow.', // PROPOSED
  limitBody: 'Try again tomorrow or contact support.',
  limitBodyNoSupport: 'Try again tomorrow.', // PROPOSED: no support address yet (D-P3-27)
  contactSupport: 'Contact support',
  failedTitle: "We couldn't send your report.",
  failedBody: 'Nothing was submitted. Try again.',
  blockFailedTitle: (first: string) => `We couldn't block ${first}.`, // PROPOSED
  blockFailedBody: 'Nothing has changed. Try again.', // PROPOSED
  tryAgain: 'Try again',
  offline: "You're offline. Connect to send this.", // PROPOSED
} as const;

/** What the host screen shows after the sheet closes (trust-safety 227 to 229). */
export const AFTER = {
  reported: 'Thanks. Our team will review this.',
  reportedMessage: 'You reported this message.',
  blocked: (first: string) => `Blocked. You won't get messages from ${first}.`,
  blockedFooter: "You can't message this person.",
  cantContact: "You can't contact this professional.",
  underReview: 'This message is under review.',
  reportedOn: (date: string) => `You reported this on ${date}`, // M-02 reminder (global-states 353)
  reportedOnBody: 'Our team is reviewing it.',
  reportedProfile: (date: string) =>
    `You reported this profile on ${date}. Our team is reviewing it.`,
  reportedProject: (date: string) => `You reported this on ${date}. It's being reviewed.`,
  signIn: 'Sign in to report this', // PROPOSED
  signInBack: (name: string) => `You will come back to ${name} as soon as you are in.`, // PROPOSED
} as const;

/** The overflow menus that open A-22 (C-4 to C-6, D-P10-18). */
export const MENU = {
  more: 'More options',
  viewProfile: 'View profile',
  blockOrReport: 'Block or report',
  reportMessage: 'Report message',
  reportProject: 'Report this project',
  reportPhoto: 'Report this photo',
} as const;

/** A-09 Blocked people (tatva-account section `blocked`, SAFETY-004). */
export const BLOCKED = {
  title: 'Blocked people',
  intro: "People you block can't message you. They aren't told.",
  emptyTitle: "You haven't blocked anyone.",
  emptyBody: 'You can block someone from a conversation or their profile.', // PROPOSED
  loadFailedTitle: "We couldn't load your blocked list",
  loadFailedBody: 'Nothing has changed. Try again.',
  tryAgain: 'Try again',
  unblock: 'Unblock',
  unblockA11y: (name: string) => `Unblock ${name}`,
  unblockTitle: (name: string) => `Unblock ${name}?`,
  unblockBody: "You'll be able to message each other again. They won't be told.",
  unblocking: 'Unblocking',
  unblocked: 'Unblocked',
  unblockFailed: "Couldn't unblock. Try again.",
  offline: 'Connect to make changes.',
  showMore: 'Show more', // PROPOSED: the account sheet draws a long list, not its paging
  homeowner: 'Homeowner',
  formerMember: 'Former member',
} as const;
