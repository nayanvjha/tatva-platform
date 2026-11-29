import type { RedesignArea, RedesignBudget, RedesignKeep } from '@tatva/contracts';

/** EC-009 copy (spec EC-R-05 setup, EC-R-06 generating, EC-R-07 results). No price, size or brand. */
export const REDESIGN = {
  appBar: 'Redesign',
  setupTitle: 'Redesign this room',
  setupLede: 'Everything has a default. Change what you like, then make the designs.',
  entry: 'Redesign this room',
  entrySub: 'Up to 4 Tatva AI designs from your photos',
  style: 'Style',
  anyStyle: 'Surprise me',
  change: 'How much change?',
  keep: 'Keep these as they are',
  note: 'Anything else? (optional)',
  notePlaceholder: 'For example: lighter colours and more plants',
  howMany: 'How many designs',
  designNoun: 'designs',
  make: (n: number) => (n === 1 ? 'Make 1 design' : `Make ${n} designs`),
  starting: 'Starting',
  startFailed: "Couldn't start the redesign. Check your connection and try again.",
  limit: "You've used your Tatva AI designs for now. Your photos are saved.",
  generatingTitle: 'Making your designs',
  stage: {
    queued: 'Waiting to start',
    concept: (i: number, n: number) => `Making design ${i} of ${n}`,
    storing: (i: number, n: number) => `Saving design ${i} of ${n}`,
  },
  notify: "We'll tell you when it's ready. You can leave this screen.",
  resultsTitle: 'Your designs',
  madeWithAi: 'Made with Tatva AI',
  notAPlan: 'Tatva AI image, not a plan. Sizes and products are not checked.',
  design: (i: number) => `Design ${i}`,
  keepThis: 'Keep this one',
  kept: 'Kept in your designs',
  changePart: 'Change one part',
  tryAgain: 'Change the whole design',
  partTitle: 'Which part?',
  partNote: 'What should change there?',
  partHint:
    "Tatva describes the part to Tatva AI in words, so the edge of the change won't be exact.",
  wholeNote: 'What should change?',
  send: 'Make it',
  cancel: 'Cancel',
  partial: (made: number, asked: number) =>
    `${made} of ${asked} designs were made. The rest could not be finished.`,
  failed: "The designs couldn't be made this time. Try again in a while.",
  cancelled: 'This redesign was stopped.',
  saveFailed: "Couldn't keep it. Try again.",
  project: (title: string) => `Saved in ${title}`,
  fromParent: 'Changed from an earlier design',
} as const;

export const BUDGET_LABEL: Record<RedesignBudget, string> = {
  refresh: 'Light touch',
  moderate: 'Some new pieces',
  makeover: 'Full makeover',
};

export const BUDGET_SUB: Record<RedesignBudget, string> = {
  refresh: 'Paint, fabrics, plants and decor',
  moderate: 'Also furniture, rugs and lights',
  makeover: 'Finishes may change too',
};

export const KEEP_LABEL: Record<RedesignKeep, string> = {
  windows: 'Windows',
  doors: 'Doors',
  flooring: 'Flooring',
  ceiling: 'Ceiling',
  wall_colour: 'Wall colour',
  existing_furniture: 'My furniture',
  lighting: 'Light fittings',
};

export const AREA_LABEL: Record<RedesignArea, string> = {
  top_left: 'Top left',
  top: 'Top',
  top_right: 'Top right',
  left: 'Left',
  centre: 'Centre',
  right: 'Right',
  bottom_left: 'Bottom left',
  bottom: 'Bottom',
  bottom_right: 'Bottom right',
};

/** EC-011 copy (spec 6.5 before and after, EC-R-10 versions). */
export const VERSIONS = {
  before: 'Your photo',
  beforeTag: 'Before',
  afterTag: 'After',
  showBefore: 'Show before',
  showAfter: 'Show after',
  divider: 'Before and after divider',
  dividerValue: (pos: number) => `${pos} percent of the design shown`,
  title: 'Your versions',
  open: 'See all versions',
  version: (n: number) => `Version ${n}`,
  kind: {
    original: 'Your photo',
    ai_redesign: 'Tatva AI design',
    copy: 'Copy',
    ai_edit: 'Tatva AI edit',
  } as const,
  current: 'Current',
  selected: 'selected',
  makeCurrent: 'Make this the current version',
  isCurrent: 'This is the current version',
  undo: 'Undo',
  redo: 'Redo',
  compare: 'Compare two versions',
  compareHint: 'Pick another version to see them side by side.',
  stopCompare: 'Stop comparing',
  note: 'Your note',
  notePlaceholder: 'For example: Mum likes this one',
  saveNote: 'Save note',
  noteSaved: 'Note saved',
  duplicate: 'Copy to a new project',
  duplicateDone: 'Copied to a new project',
  keptNote: 'Every version is kept. Making one current never deletes the others.',
  conflict: 'This design changed on another device. Here is the latest; nothing was changed.',
  failed: "Couldn't load your versions. Check your connection and try again.",
  actionFailed: "That didn't work. Try again.",
  retry: 'Try again',
  empty: 'No versions yet. Keep a design and it will appear here.',
} as const;

/**
 * EC-011a copy (spec EC-R-11 download). The mark is part of the picture and cannot be switched off
 * (D-EC-11A01); the size is said before anything is downloaded to the phone (spec 9.1).
 */
export const EXPORT = {
  heading: 'Download',
  image: 'Download this design',
  pair: 'Download before and after',
  title: 'Download with "Made with Tatva AI"',
  lede: 'A PNG picture. "Made with Tatva AI" is part of the picture and cannot be removed.',
  stage: {
    queued: 'Waiting to start',
    reading_image: 'Reading your design',
    adding_mark: 'Adding the "Made with Tatva AI" mark',
    writing_file: 'Saving the picture',
    ready: 'Ready',
    failed: 'Stopped',
    cancelled: 'Stopped',
  } as const,
  ready: 'Your picture is ready',
  size: (w: number, h: number, bytes: number) =>
    `${w} by ${h} pixels, ${(bytes / 1_000_000).toFixed(1)} MB`,
  share: 'Share or save',
  done: 'Done',
  stop: 'Stop',
  failed: "Couldn't make the picture. Try again.",
  retry: 'Try again',
  needsConnection: 'Needs a connection',
} as const;

/**
 * EC-010 copy (spec EC-R-05b shortlist, EC-R-09 products in this design). The four label words and
 * their notes come from `MATCH_LABEL_TEXT` and `MATCH_LABEL_NOTE` in @tatva/contracts, never from
 * here. No price, total or score anywhere (D-EC-0601, D-EC-1004).
 */
export const PRODUCTS = {
  section: 'Products to use',
  sectionSub: (max: number) =>
    `Real products from Tatva's catalogue. Pick up to ${max}; Tatva AI places them in your room.`,
  loading: 'Finding products',
  failed: "Couldn't load products. You can still make the designs without them.",
  pickRoom: 'Which room is this? Tatva matches products to it.',
  noCategories:
    'Nothing to match for this much change. Tatva AI will change paint, fabrics and decor.',
  none: (label: string) => `No ${label.toLowerCase()} on Tatva yet.`,
  willDraw: 'Tatva AI will draw one, labelled "Tatva AI approximation".',
  willConcept: 'Made to order, labelled "Custom concept".',
  use: 'Use',
  using: 'Using',
  remove: (name: string) => `Remove ${name}`,
  add: (name: string) => `Use ${name}`,
  full: (max: number) => `You've picked ${max}. Remove one to swap it.`,
  photoOnly: "Its photo can't be changed by Tatva AI, so it will show as a similar product.",
  open: 'Products in this design',
  title: 'Products in this design',
  lede: 'Each item says whether it is a real product or drawn by Tatva AI.',
  noTotal: (n: number) =>
    n === 1
      ? 'Prices are not shown on Tatva yet, so there is no total. 1 product has no price.'
      : `Prices are not shown on Tatva yet, so there is no total. ${n} products have no price.`,
  gone: (n: number) =>
    n === 1 ? '1 product is no longer listed.' : `${n} products are no longer listed.`,
  empty: 'No products were matched for this design.',
  priceLine: 'Price not shown on Tatva yet',
  by: (brand: string) => `by ${brand}`,
} as const;

/**
 * EC-018 copy (spec EC-J-04 share, EC-J-07 approve, EC-M-03 send to a professional). A link always
 * ends; the person who opens it sees only this version, with "Made with Tatva AI" kept, and never the
 * phone number, name or note. Approval is the person's own named action; AI never approves.
 */
export const SHARE = {
  heading: 'Share and approve',
  open: 'Share this version',
  title: 'Share this version',
  lede: 'People you share with see only this version and its "before" photo, marked "Made with Tatva AI". They never see your phone number, your name or your note.',
  linkHeading: 'View-only link',
  linkHelp: 'Anyone with the link can look. They cannot change anything.',
  life: 'How long the link works',
  days30: '30 days',
  days7: '7 days',
  makeLink: 'Make a view-only link',
  making: 'Making the link',
  shareLink: 'Share the link',
  linkTitle: (title: string) => `${title}, a room design`,
  until: (d: string) => `Works until ${d}`,
  stop: 'Stop sharing',
  stopped: 'The link no longer works.',
  noOrigin: 'The link is made, but this build has no website address to share it with.',
  limit: 'This design has the most links it can have. Stop one to make another.',
  sendHeading: 'Send to a professional',
  sendHelp: 'They see this version on the Tatva website. You can stop it at any time.',
  sendNone: 'You have no open conversations with professionals yet.',
  note: 'A note for them (optional)',
  send: 'Send',
  sending: 'Sending',
  sent: (name: string) => `Sent to ${name}.`,
  sentTo: (name: string) => `Shared with ${name}`,
  sendBlocked: 'Remove phone numbers and links from the note.',
  sendClosed: 'This conversation cannot take a design now.',
  approveHeading: 'Your approval',
  approve: 'Approve this version',
  /** W0.04: what the approvals record holds for a room design approval. */
  approvalSubject: (title: string) => `Room design ${title}`,
  approveTitle: 'Approve this version?',
  approveBody: 'Your name and the date are recorded with it. You can withdraw it later.',
  approveConfirm: 'Approve',
  approved: (n: number, d: string) => `Version ${n} has your approval, given on ${d}.`,
  approvedOther: (n: number) => `Version ${n} has your approval.`,
  withdraw: 'Withdraw approval',
  withdrawn: 'Approval withdrawn.',
  failed: "That didn't work. Try again.",
  loadFailed: "Couldn't load what is shared. Try again.",
  retry: 'Try again',
  done: 'Done',
} as const;

/** Wall Studio: the AI hub card that goes from a photo straight to the redesign setup. */
export const WALL_START = {
  title: 'Design your wall',
  sub: 'Take a photo of a wall, say what you would like, and see it redesigned.',
};

/**
 * ARD 04B: the AI hub card for the AI Redesign workspace (D-ARD-01). The subtitle is
 * `ws.home.subtitle` from 04-COPY, the same words as the web hub row (04A `WORKSPACE_HUB_CARD`).
 */
export const WORKSPACE_START = {
  // T2-1: the one way in to AI room design; the reading, design, moodboard and edits live there.
  title: 'Design my room with Tatva AI',
  sub: 'Add a photo. Tatva reads the room, explains a design and makes it for you.',
};

/** T2-1: the main action on the room reading (the founder's 26 Nov walk found it as a list row). */
export const GENERATE_FROM_READING = {
  label: 'Generate my design with Tatva AI',
  sub: 'Uses this photo and what we read from it.',
};

/** ARD 13 (D-ARD-20): an AI image not yet approved by the image check, or held by it. */
export const AI_REVIEW = {
  checking: 'This image is being checked. You can share it once the check is done.',
  held: 'This image was held by our safety check. Nothing was used up.',
} as const;

/** The line for an `AI_OUTPUT_UNDER_REVIEW` refusal (`details.state` is `checking` or `held`). */
export function underReviewLine(details: Record<string, unknown>): string {
  return details.state === 'held' ? AI_REVIEW.held : AI_REVIEW.checking;
}
