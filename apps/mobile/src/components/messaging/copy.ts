/**
 * Messaging copy (P9, P12), exact from the main sheets (tatva-messaging-homeowner,
 * tatva-messaging-professional, tatva-components-content 51.x) and the frames file
 * `phases/.p9-design-frames.txt`. Lines the sheets mark PROPOSED, and lines no frame draws, are
 * marked PROPOSED here.
 */
import { DECLINE_REASON_CHOICE, DECLINE_REASON_LABEL, type DeclineReasonCode } from '@tatva/core';

export const ROW = {
  you: 'You: ',
  formerMember: 'Former member',
  declined: 'Declined',
  closed: 'Closed',
  /** M-01 row of a blocked conversation (trust-safety 333; neutral on both faces, D-P10-16). */
  blocked: 'Blocked',
  newEnquiry: 'Enquiry',
  waiting: (age: string) => `Waiting ${age}`,
  callLink: 'Call link',
  /** Screen-reader name of a row (51.1 note). */
  a11y: (
    name: string,
    verified: boolean,
    unread: number,
    time: string,
    tag: string | null = null,
  ) =>
    [
      name,
      verified ? 'verified' : null,
      tag,
      unread > 0 ? `${unread} unread` : null,
      `last message ${time}`,
    ]
      .filter(Boolean)
      .join(', '),
} as const;

export const DELIVERY = {
  sending: 'Sending',
  sent: (time: string) => `Sent · ${time}`,
  failed: 'Not sent. Tap to retry.',
  failedCard: 'Not sent. Tap to try again',
} as const;

export const BUBBLE = {
  hidden: 'This message was removed by Tatva.',
  /** Held after reports, pending staff review (SRS C-27, D-P10-12). */
  underReview: 'This message is under review.',
  unknown: "This message can't be shown in this version of Tatva.", // PROPOSED
  copyText: 'Copy text', // PROPOSED
  copied: 'Copied', // PROPOSED
  enquirySent: (first: string) => `Enquiry sent. ${first} has been notified.`,
} as const;

export const COMPOSER = {
  placeholder: (first: string) => `Message ${first}`,
  send: 'Send',
  empty: 'Write a message.',
  limit: 'Messages can be up to 4,000 characters.',
  counter: (n: number) => `${n.toLocaleString('en-IN')} / 4,000`,
  offline: "You're offline. Your message will stay here until you're back online.",
  offlinePro: "You're offline. Your message is kept here.",
  rateLimited: (wait: string) =>
    `You've sent a lot of messages in the last hour. You can send more in ${wait}.`,
  sendingQuickly: "You're sending messages quickly. Wait a moment and try again.",
  callLink: 'Share a call link',
} as const;

/**
 * The composer menus (Amendment A): the homeowner's plus button "More actions" (tatva-messaging-
 * homeowner "M-02 / Composer menu") and the professional's circle-plus "Tools" (tatva-messaging-
 * professional 70.12). Both open "Add to this conversation". The row descriptions are PROPOSED on
 * the sheets.
 */
export const COMPOSER_MENU = {
  more: 'More actions',
  tools: 'Tools',
  title: 'Add to this conversation',
  callLinkSub: 'Paste a Google Meet or Zoom link', // PROPOSED
  board: 'Share a board',
  boardSubHome: (first: string) => `${first} can view it, not change it.`, // PROPOSED
  boardSubPro: 'Choose one of your boards', // PROPOSED
  /** A board card is never a first reply (D-MB3-06), so the row waits for it (D-NG-23). */
  boardAfterReply: 'You can share a board after your first reply.', // PROPOSED
} as const;

/** The board picker that "Share a board" opens inside M-02 (D-NG-22); no frame draws it. */
export const BOARD_PICKER = {
  title: 'Choose a board', // PROPOSED
  loading: 'Loading your boards', // PROPOSED
  emptyTitle: 'You have no boards yet.', // PROPOSED
  emptyBody: 'Make one in Canvas, then share it here.', // PROPOSED
  toCanvas: 'Go to Canvas', // PROPOSED
} as const;

/** System lines (D-P9-23); `name` is the professional's first name for the homeowner. */
export const SYSTEM = {
  declined: (name: string, reason: DeclineReasonCode) =>
    `${name} declined this enquiry. Reason: ${DECLINE_REASON_LABEL[reason]}.`,
  declinedByYou: (reason: DeclineReasonCode) =>
    `You declined this enquiry. Reason: ${DECLINE_REASON_LABEL[reason]}.`, // PROPOSED
  note: (name: string, note: string) => `${name}: "${note}"`,
  reopened: (name: string) => `${name} sent a new enquiry.`, // PROPOSED
  unavailable: (name: string) => `${name} isn't taking new enquiries right now`,
  unavailableSelf: 'Your verification is paused. This conversation continues.', // PROPOSED
  available: (name: string) => `${name} is taking new enquiries again.`, // PROPOSED
  availableSelf: 'Your verification is back. You can receive new enquiries.', // PROPOSED
  memberLeft: 'This member has left Tatva',
  closed: 'This conversation is closed.',
} as const;

export const FOOTER = {
  declined: (name: string, date: string | null) =>
    date
      ? `This enquiry is closed. You can contact ${name} again from ${date}.`
      : 'This enquiry is closed.',
  findOthers: 'Find other professionals',
  reenquiry: (name: string) => `You can send ${name} a new enquiry.`,
  sendNew: 'Send a new enquiry',
  declinedByYou: 'You declined this enquiry. This conversation is closed.',
  formerMember: 'This member has left Tatva. You can read earlier messages.',
  formerMemberPro: 'This person is no longer on Tatva. You can still read this conversation.',
  unavailable: (name: string) =>
    `${name} isn't available on Tatva right now. You can read earlier messages.`,
  suspended: 'You can read this conversation. Sending is paused while your account is suspended.', // PROPOSED
  offline: 'Connect to make changes.',
} as const;

export const HEADER = {
  formerMember: 'Former member',
  noLonger: 'No longer on Tatva',
} as const;

export const PHONE_NOTICE = {
  title: 'Before you share a number',
  body: "For your safety, Tatva doesn't share phone numbers. If you share yours, the other person can contact you outside Tatva, where we can't help if something goes wrong.",
  edit: 'Edit message',
  send: 'Send anyway',
  bannerBody:
    "Tatva doesn't share phone numbers. If you share yours, we can't help with contact outside Tatva.",
} as const;

export const DECLINE = {
  open: 'Decline',
  title: 'Decline this enquiry',
  consequence: (first: string) =>
    `${first} is told politely and this conversation closes. They can send a new enquiry later.`, // PROPOSED
  reason: 'Reason',
  choices: DECLINE_REASON_CHOICE,
  note: 'Add a note (optional)',
  noteRequired: 'Add a note',
  noteHelp: (first: string) => `${first} will see this note in the conversation.`,
  noteCounter: (n: number) => `${n} / 500`,
  submit: 'Decline enquiry',
  submitting: 'Declining',
  cancel: 'Cancel',
  close: 'Close',
  alreadyReplied: "You've already replied, so this enquiry can't be declined.",
  network: "Couldn't decline. Check your connection and try again.",
  offline: "You're offline. Connect to decline.",
  blocked: 'You can’t message this person.',
  done: 'You declined this enquiry. This conversation is closed.',
  hint: 'Replying accepts this enquiry. You can decline instead.',
} as const;

export const CALL_LINK = {
  title: 'Share a call link',
  field: 'Call link',
  placeholder: 'https://meet.google.com/...',
  paste: 'Paste', // PROPOSED
  clear: 'Clear',
  helper: 'Paste a Google Meet or Zoom link that starts with https://',
  valid: (label: string) => `${label} link`, // PROPOSED
  invalid: 'Use a Google Meet or Zoom link that starts with https://.',
  caption: 'Calls happen in the app you choose, outside Tatva. Agree the time in your messages.',
  send: 'Send link',
  sendNew: 'Send new link', // PROPOSED
  sending: 'Sending',
  cancel: 'Cancel',
  close: 'Close',
  network: "Couldn't send the link. Check your connection and try again.",
  quickly: "You're sending messages quickly. Wait a moment and try again.",
  closed: 'This conversation is closed.',
  blocked: 'You can’t message this person.',
  offline: "You're offline. Connect to send the link.",
} as const;

export const CARD = {
  title: 'Call link',
  join: 'Join call',
  copy: 'Copy link',
  edit: 'Edit link',
  caption: 'Calls happen in the app you choose, outside Tatva.',
  askNew: (first: string) => `If the link doesn't open, ask ${first} for a new one.`,
  replaced: (time: string) => `Call link replaced · ${time}`,
  newerBelow: 'A newer call link was shared below.',
  offline: 'Connect to the internet to join.',
  copied: 'Link copied',
  couldNotOpen: "Couldn't open the link. Copy it and try in your browser.",
} as const;

export const JOIN = {
  title: "You're leaving Tatva",
  body: (app: string) =>
    `This call opens in ${app}. Tatva isn't part of the call and can't see or record it.`,
  open: (app: string) => `Open ${app}`,
  cancel: 'Cancel',
  copy: 'Copy link',
} as const;

export const PILL = {
  newMessages: (n: number) => (n === 1 ? '1 new message' : `${n} new messages`),
} as const;

/** M-03 Start an enquiry (tatva-messaging-homeowner section m-03, prompt 14.1). */
export const ENQUIRY = {
  title: (first: string) => `Message ${first}`,
  /** M-03 "Blocked" (messaging-homeowner 252), the same for both directions (P10). */
  blocked: "You can't message this professional",
  category: 'What is it about?',
  locality: 'Where is the work?',
  message: 'Your message',
  helper: "Describe the work, the rooms and when you'd like to start.",
  moreNeeded: (n: number) => `${n} more ${n === 1 ? 'character' : 'characters'} needed`,
  tooShort: (first: string, min: number) =>
    `Write at least ${min} characters so ${first} understands what you need.`,
  privacyArea: (first: string) =>
    `${first} will see your name, this message and your area. Tatva doesn't share your phone number.`,
  privacy: (first: string) =>
    `${first} will see your name and this message. Tatva doesn't share your phone number.`, // PROPOSED
  send: 'Send enquiry',
  sending: 'Sending',
  draftRestored: 'Draft restored', // PROPOSED
  /** The editable first line when the enquiry starts from a C-02 idea (spec 60.2, D-A2-13). */
  ideaDraft: (first: string, title: string) =>
    `Hi ${first}, I saw your project '${title}' on Tatva.`,
  offlineReason: 'Connect to send a message.', // PROPOSED
  limitTitle: (n: number) =>
    `You've started ${n} new enquiries in the last 24 hours, which is the limit`,
  limitBody: (time: string) =>
    `You can still message professionals you've already contacted, or start a new enquiry after ${time}.`,
  goToMessages: 'Go to messages',
  waitTitle: (first: string, date: string) => `You can contact ${first} again from ${date}`,
  closedTitle: 'This conversation is closed.',
  notAcceptingTitle: (name: string) => `${name} isn't accepting new enquiries right now`,
  notAcceptingBody: "Your message wasn't sent.",
  findSimilar: 'Find similar professionals',
  notFoundTitle: (name: string) => `${name} isn't available on Tatva right now`,
  notFoundBody: 'You can look for other professionals near you.',
  backToDiscover: 'Back to Discover',
  failedTitle: "We couldn't send your enquiry",
  failedBody: 'Your message is saved here. Try again.',
  discardTitle: 'Discard this message?',
  discardBody: (first: string) => `Your message to ${first} hasn't been sent.`,
  discard: 'Discard',
  keepWriting: 'Keep writing',
  roleTitle: 'This needs your homeowner profile', // PROPOSED
  roleBody:
    "You're using Tatva as a professional. Switch to your homeowner profile to send an enquiry.", // PROPOSED
  roleSwitch: 'Switch to Homeowner', // PROPOSED
  notNow: 'Not now',
} as const;

/** The contact bar's P9 states (H-32 and H-34 contact frames, prompt 14.3). */
export const CONTACT_P9 = {
  openConversation: 'Open conversation', // PROPOSED
  waiting: (first: string, date: string) => `You can message ${first} again from ${date}.`,
} as const;

/** M-01 Inbox, both faces (tatva-messaging-homeowner, tatva-messaging-professional, global states). */
export const INBOX = {
  title: 'Messages',
  all: 'All',
  newEnquiries: (n: number | null) => (n ? `New enquiries ${n > 99 ? '99+' : n}` : 'New enquiries'),
  emptyHomeTitle: 'No messages yet',
  emptyHomeBody: 'Find a professional and message them from their profile.',
  discover: 'Discover professionals',
  emptyProTitle: 'No conversations yet',
  emptyProVerified: 'Enquiries from homeowners appear here.',
  improvePortfolio: 'Improve your portfolio',
  emptyProUnverified: "Homeowners can message you once you're verified.",
  checkVerification: 'Check verification',
  newEmpty: "No new enquiries. You're up to date.",
  showAll: 'Show all',
  refreshFailedHome: "We couldn't refresh your messages",
  refreshFailedHomeBody: 'Showing what we last loaded.',
  tryAgain: 'Try again',
  refreshFailedPro: "Couldn't refresh.",
  refreshFailedProBody: (time: string) => `Showing what we last loaded at ${time}.`, // PROPOSED in the sheet
  retry: 'Retry',
  errorHome: "We couldn't load your messages",
  errorPro: 'We could not load your messages',
  errorBody: 'Check your connection and try again.',
  errorCode: 'TVA-MSG-503',
  offlineTitle: "You're offline",
  offlineBody: "Your messages will appear here when you're back online.",
  lastUpdated: (time: string) => `Last updated ${time}`,
  onHoldTitle: 'Your account is on hold',
  onHoldBody: "You can read messages but can't reply.",
  loadMore: 'Load more',
  /** A-17 row into the read-only inbox. PROPOSED */
  readMessages: 'Read your messages',
} as const;

/** P-10 "New enquiries" block (tatva-messaging-professional). */
export const P10_ENQUIRIES = {
  title: 'New enquiries',
  waiting: (n: number) => `${n} waiting for your reply`,
  oldest: (age: string) => `Oldest: ${age}`,
  reply: 'Reply',
  offline: 'Connect to the internet to continue.',
} as const;

/** H-11 conversations slot (tatva-home-navigation; heading PROPOSED in the sheet). */
export const H11 = {
  title: 'Pick up where you left off',
  allMessages: 'All messages',
  /** One line in place of a source that failed (tatva-home-navigation "Partial data", D-A1-14). */
  sourceFailed: {
    conversations: "Messages couldn't load. Try again.",
    boards: "Boards couldn't load. Try again.",
    ai_designs: "Tatva AI designs couldn't load. Try again.",
  },
  tryAgain: 'Try again',
  /** "Refresh failed, cached shown", under "Last updated {time}". */
  refreshFailed: "We couldn't refresh. Try again.",
  aiSaved: (date: string) => `Saved ${date}`,
  /** The run summary carries no "{n} of {m}", so the generating row names the state only (D-A1-24). */
  aiGenerating: 'Generating',
  aiFailed: "Didn't finish. Try again.",
} as const;

/** M-02 Conversation, both faces (tatva-messaging-homeowner m-02, tatva-messaging-professional). */
export const THREAD = {
  loadEarlier: 'Load earlier messages',
  /** The disabled composer while the thread loads, before the name is known. PROPOSED */
  loadingComposer: 'Message',
  empty: 'No messages to show.',
  goneHome: "This conversation isn't available",
  gonePro: 'This conversation is no longer available.',
  goneBody: 'It may have been removed, or you may no longer have access.',
  backToMessages: 'Back to messages',
  allMessages: 'All messages',
  failedHome: "We couldn't load this conversation", // PROPOSED
  failedPro: 'We could not load this conversation',
  failedBody: 'Check your connection and try again.',
  tryAgain: 'Try again',
  failedCode: 'TVA-MSG-504',
  suspendedTitle: 'Your account is suspended',
  suspendedBody: 'You can read your messages.',
  seeDetails: 'See details',
  notTaking: (first: string) => `${first} isn't taking new enquiries right now`,
  notTakingBody: 'You can continue this conversation.',
  profileHidden:
    "Your profile is hidden, so you won't receive new enquiries. This conversation stays open.", // PROPOSED
  keepOnTatva: 'Keep the conversation on Tatva. Tatva never shows your phone number to anyone.',
  newEnquiry: 'New enquiry',
  received: (when: string) => `Received ${when}`,
  about: (context: string) => `Enquiry about ${context}`, // PROPOSED
  replyTo: (first: string) => `Reply to ${first}`,
  refusedClosed: "This conversation is closed, so your message wasn't sent.",
  refusedDeclined: 'This enquiry was closed before your message was sent.', // PROPOSED
  edit: 'Edit',
  messageFrom: (first: string) => `Message from ${first}`,
  yourMessage: 'Your message', // PROPOSED
  /** The 429 wait as "12:40" (minutes and seconds). */
  wait: (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
} as const;

/**
 * P2.5 design parity (083 to 087): sharing a home project with an enquiry. The sharing words are
 * new and wait for counsel, so the whole flow is behind `enquiry_project_share` (off everywhere).
 * The reference's "If Meera accepts, they join this project ... can see and edit it" and "Join the
 * project" are not used: no route turns an enquiry into a project membership (reported, P2.5).
 */
export const PROJECT_SHARE = {
  project: 'Project',
  optional: 'Share a project, optional',
  projectLabel: 'PROJECT',
  whatToShare: 'What to share',
  change: 'Change',
  remove: 'Remove',
  pickTitle: 'Choose a project',
  pickEmpty: 'You have no projects of your own to share yet.',
  loadFailed: "We couldn't load your projects",
  loadFailedBody: 'Check your connection and try again.',
  brief: 'The brief',
  noBrief: 'This project has no brief yet.',
  board: 'A board',
  plan: 'A plan version',
  planLine: (title: string, v: number) => `${title}, version ${v}`,
  nothingYet: 'This project has no brief, boards or saved plans yet.',
  willSee: (first: string) => `${first} will see`,
  noContact: 'No contact details are shared.',
  tickOne: 'Tick at least one thing to share.',
  done: 'Done',
  cardLabel: 'Shared project',
  cardOpen: 'See what was shared',
  sharedTitle: 'Shared project',
  sharedHeading: (first: string) => `${first} shared a project with you`,
  sharedHeadingMine: 'You shared a project',
  sharedWithYou: 'Shared with you',
  sharedByYou: 'What you shared',
  briefRow: (project: string) => `Brief, ${project}`,
  boardRow: (title: string) => `Board, ${title}`,
  planRow: (v: number, title: string) => `Plan version ${v}, ${title}`,
  planOnWeb: 'Plans open on the web for now.',
  noLongerShared: 'No longer shared',
  readFailed: "We couldn't load what was shared",
  notFound: 'This share is no longer available.',
} as const;
