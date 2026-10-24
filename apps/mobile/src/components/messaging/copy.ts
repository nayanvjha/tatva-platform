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
  newEnquiry: 'New',
  callLink: 'Call link',
  /** Screen-reader name of a row (51.1 note). */
  a11y: (name: string, verified: boolean, unread: number, time: string) =>
    [
      name,
      verified ? 'verified' : null,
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
