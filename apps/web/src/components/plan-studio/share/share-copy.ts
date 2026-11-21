import type { PlanMemberRole, PlanShareExpiry } from '@tatva/contracts';

/**
 * BF-140 section 8: the sharing words, word for word (copy deck `design-sheets/copy.md`). Roles in
 * plain words (D-BF-1401); link life choices with 30 days first chosen (D-BF-1402).
 */
export const SHARE_COPY = {
  title: 'Share your home plan',
  button: 'Share',
  signed_out: 'Save this plan to your account to share it.',
  save: 'Save to my account',
  link_heading: 'Share with my architect',
  link_help: 'Anyone with this link can look at your plan. They cannot change it.',
  link_life: 'How long the link works',
  make_link: 'Make a view-only link',
  copy_link: 'Copy link',
  stop: 'Stop sharing',
  copied: 'Link copied.',
  stopped: 'This link no longer works.',
  empty: 'You have not shared this plan yet.',
  making: 'Making your link',
  link_error: 'The link could not be made. Try again.',
  link_made_on: (date: string) => `Link made on ${date}`,
  link_until: (date: string) => `Works until ${date}`,
  link_forever: 'Works until you stop it',
  invite_heading: 'Invite people',
  phone_label: 'Their phone number',
  role_label: 'What they can do',
  more: 'More choices',
  editor_confirm: 'They can change your plan. You can undo their changes from Versions.',
  editor_yes: 'Yes, let them change it',
  invite: 'Invite',
  inviting: 'Inviting',
  pending: 'Invited. They will see it when they sign in to Tatva with this number.',
  invited: (name: string) => `Invited ${name}.`,
  number_ending: (last4: string) => `Number ending ${last4}`,
  remove: 'Remove',
  removed: 'They can no longer open this plan.',
  invite_error: 'The invitation could not be sent. Try again.',
  invite_bad_number: 'Enter a 10 digit Indian mobile number.',
  invite_own: 'This is your own number.',
  invite_exists: 'This person is already on the plan.',
  invite_limit: 'This plan has the most people it can have.',
  send_heading: 'Send to a Tatva professional',
  send_help:
    'The professional will see this plan read-only. They cannot change it. You can stop sharing at any time.',
  send_pick: 'Choose a conversation',
  send_none: 'You have no conversations with professionals yet.',
  send_find: 'Find a professional',
  send_note: 'A note for them (optional)',
  send: 'Send',
  sending: 'Sending',
  sent: (name: string) => `Sent to ${name}.`,
  send_closed: 'This conversation is closed. You cannot send plans to it.',
  send_error: 'The plan could not be sent. Try again.',
  send_blocked_text: 'Remove phone numbers and links from the note.',
  sent_to: (name: string) => `Shared with ${name}`,
  send_someone: 'a professional',
  send_stopped: 'They can no longer open this plan.',
  try_again: 'Try again',
  close: 'Close',
} as const;

export const ROLE_WORDS: Record<PlanMemberRole, string> = {
  viewer: 'Can look',
  commenter: 'Can look and comment',
  editor: 'Can change the plan',
};

export const EXPIRY_WORDS: Record<PlanShareExpiry, string> = {
  '7_days': '7 days',
  '30_days': '30 days',
  never: 'Until I stop it',
};

/** The default link life (D-BF-1402, proposal). */
export const DEFAULT_EXPIRY: PlanShareExpiry = '30_days';

/** The shared view's words (section 8). */
export const SHARED_VIEW_COPY = {
  banner: 'Shared with you. You can look at this plan but not change it.',
  screening: 'This is a screening check, not a building approval.',
  stopped: 'This link has stopped working. Ask the person who shared it for a new one.',
  loading: 'Opening the plan',
  see_3d: 'See in 3D',
  see_2d: 'See the plan',
  checks: 'Checks on this plan',
  vastu: 'Vastu',
  version: (n: number) => `Version ${n}`,
  updated_since: (sent: number, now: number) =>
    `Updated since it was sent (version ${sent} then, ${now} now)`,
  make_own: 'Make your own plan',
  received_banner: (name: string) =>
    `${name} sent you this plan. You can look at it but not change it.`,
  received_stopped: 'The homeowner stopped sharing this plan.',
  pack_later: 'Drawings for professionals are not ready yet.',
  sign_in: 'Sign in to Tatva to open this plan.',
  sign_in_button: 'Sign in',
} as const;

/** The view-only link a person copies (never shown again once the dialog closes). */
export function shareUrl(origin: string, token: string): string {
  return `${origin}/studio/plan/shared/${token}`;
}
