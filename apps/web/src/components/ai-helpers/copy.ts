import {
  AI_PAUSED_TEXT,
  CHECK_FAILED_TEXT,
  INPUT_REJECTED_TEXT,
  PROVIDER_DOWN_TEXT,
  PROVIDER_DOWN_TITLE,
  PROVIDER_BAD_REQUEST_TEXT,
  STALE_RUN_TEXT,
  type RoomPhotoRefusal,
  type RoomPhotoWarning,
  type RoomType,
} from '@tatva/contracts';

/**
 * Web AI helpers copy. Word for word from the phone app's AI copy (`apps/mobile/src/components/ai/
 * copy.ts`, `room-copy.ts`, `brief-copy.ts`), which cite the design prompts 66 and 68 and the
 * `tatva-ai-homeowner` sheet, so the two surfaces say the same thing. Lines the web had to add
 * (sign-in, the hub list, the professional note) are marked WEB. No string lives in JSX.
 */

export const AI_TAG = 'Made with Tatva AI';
/** The "Test answer" label while every route is the fake adapter (D-TB-17). */
export const TEST_ANSWER = 'Test answer';

/** WEB: the main navigation link for signed-in members. */
export const NAV = { label: 'Member', link: 'Design with Tatva AI' } as const;

export const HUB = {
  title: 'Design with Tatva AI',
  headline: 'See your room another way.',
  lead: 'Show Tatva a photo of your room. Get concepts to discuss with a verified professional.',
  honesty:
    "Concepts are not plans. Tatva doesn't measure rooms, price work or choose a professional for you.",
  statusFailed: "We couldn't check Tatva AI right now. Try again.",
  retry: 'Try again',
  helpers: 'Tatva AI helpers', // WEB
  open: 'Open', // WEB
  privacy:
    'Your photos and words may be processed outside India by an outside AI service chosen by Tatva.', // WEB, from the consent sheet's "Who processes it"
  reviewConsent: 'Review Tatva AI consent',
  declinedBanner:
    'You chose not to use Tatva AI processing. Everything else on Tatva works as before.',
} as const;

/** WEB: the sign-in and frame states. */
export const FRAME = {
  loading: 'Loading',
  signInTitle: 'Sign in to use Tatva AI helpers',
  signInBody: 'Your room readings, briefs and moodboards stay in your account.',
  signIn: 'Sign in',
  failed: "We couldn't load this page. Check your connection and try again.",
  retry: 'Try again',
  professionalTitle: 'These helpers are for homeowners',
  professionalBody:
    'Professional drafts (client brief, quotation and client update) are made inside a conversation in the Tatva app.',
  back: 'Back to Design with Tatva AI',
} as const;

/** One helper row on the hub. WEB titles and subs reuse the phone's start cards where they exist. */
export const HELPER = {
  room: {
    title: 'Start from a room photo',
    sub: 'We read the room and show you what we can see.',
  },
  brief: {
    title: 'Start from a brief',
    sub: 'Answer a few questions and get a brief you can send to a professional.',
  },
  moodboard: {
    title: 'Tatva AI moodboard',
    sub: 'Colours, materials and a furniture direction from a brief or a room reading.',
  },
  redesign: {
    title: 'Redesign this room',
    sub: 'Concepts of your room in a new style.',
  },
  plan: {
    title: 'Plan helpers',
    sub: 'Brief, edit and explain help inside the Plan Studio.',
  },
  pro: {
    title: 'Professional drafts',
    sub: 'Client brief, quotation and client update, inside a conversation.',
  },
  state: {
    ready: 'Ready',
    not_set_up: 'Not set up yet',
    paused: 'Paused for now',
    limit_reached: "This month's uses are used",
    from_result: 'From a brief or a room reading',
    in_app: 'In the Tatva app',
    in_plan_studio: 'In the Plan Studio',
    homeowners_only: 'For homeowners',
  },
  notSetUpLine:
    "Tatva AI designs aren't switched on for this test version yet. Your photo and choices are saved, and you can continue as soon as it's ready.",
} as const;

export type AiStateName =
  | 'consent_declined'
  | 'not_set_up'
  | 'service_paused'
  | 'limit_reached'
  | 'account_restricted'
  | 'consent_withdrawn'
  | 'failed'
  | 'timed_out'
  /** ARD 03A: J-42 stopped a run that stopped moving (`STALE_RUN`); its use was returned. */
  | 'stale_run'
  /** ARD 03B: the image service could not take the request (`PROVIDER_BAD_REQUEST`). */
  | 'bad_request'
  /** ARD 03B: the image service could not use the photo (`INPUT_REJECTED`). */
  | 'input_rejected'
  /** ARD 06: the result did not pass the output checks (`CHECK_FAILED`). */
  | 'check_failed'
  | 'validation_removed'
  | 'empty_output'
  | 'content_policy'
  /** MVP-T46: the outside service failed (`PROVIDER_UNAVAILABLE`, `PROVIDER_RATE_LIMITED`). */
  | 'provider_down';

/** The phone's AI-11 states (prompt 68.2) the web shows, exact copy. */
export function stateCopy(
  name: AiStateName,
  vars: { resetDate?: string } = {},
): { title: string | null; body: string; tone: 'info' | 'warning' | 'danger' | 'neutral' } {
  switch (name) {
    case 'consent_declined':
      return {
        title: 'Tatva AI is off for this',
        body: 'You can do this yourself, or turn on Tatva AI processing later in Account.',
        tone: 'info',
      };
    case 'not_set_up':
      return { title: 'Not set up yet', body: HELPER.notSetUpLine, tone: 'neutral' };
    case 'service_paused':
      return {
        title: 'Tatva AI is paused for now',
        // MVP-T46: true for the kill switch and the monthly spend cap alike.
        body: AI_PAUSED_TEXT,
        tone: 'info',
      };
    case 'limit_reached':
      return {
        title: "You've used this month's Tatva AI designs",
        body: [
          vars.resetDate ? `You can make more after ${vars.resetDate}.` : null,
          'You can still save ideas, build boards and message professionals.',
        ]
          .filter(Boolean)
          .join(' '),
        tone: 'neutral',
      };
    case 'account_restricted':
      return {
        title: "Tatva AI isn't available on a suspended account",
        body: 'You can still read your messages.',
        tone: 'neutral',
      };
    case 'consent_withdrawn':
      return {
        title: 'Tatva AI processing is off',
        body: 'Your past Tatva AI designs stay until you delete them.',
        tone: 'info',
      };
    case 'failed':
      return {
        title: "That didn't work",
        body: "We couldn't make this. Your photo and choices are kept.",
        tone: 'danger',
      };
    case 'timed_out':
      return {
        title: 'No response from Tatva AI',
        body: 'Your choices are kept. Try again in a few minutes.',
        tone: 'danger',
      };
    case 'stale_run':
      return { title: "That didn't work", body: STALE_RUN_TEXT, tone: 'danger' };
    case 'bad_request':
      return { title: "That didn't work", body: PROVIDER_BAD_REQUEST_TEXT, tone: 'danger' };
    case 'input_rejected':
      return { title: "That photo didn't work", body: INPUT_REJECTED_TEXT, tone: 'warning' };
    case 'check_failed':
      return { title: "That didn't work", body: CHECK_FAILED_TEXT, tone: 'danger' };
    case 'validation_removed':
      return {
        title: 'We removed part of the result',
        body: "It included figures we don't allow Tatva AI to give, such as prices or measurements.",
        tone: 'warning',
      };
    case 'empty_output':
      return {
        title: 'Nothing came back',
        body: 'Try again with a little more detail.',
        tone: 'neutral',
      };
    case 'content_policy':
      return {
        title: null,
        body: "We can't work with this. Try a different photo or description.",
        tone: 'neutral',
      };
    case 'provider_down':
      return { title: PROVIDER_DOWN_TITLE, body: PROVIDER_DOWN_TEXT, tone: 'danger' };
  }
}

/** AIConsentSheet (68.4), homeowner lines. */
export const CONSENT = {
  title: 'Before we use Tatva AI',
  sentTitle: 'What is sent',
  sentHomeowner: 'The photo you choose and the choices you make.',
  sentNever: 'Photos with people or documents are not sent.',
  whoTitle: 'Who processes it',
  whoProvider:
    'An outside AI service chosen by Tatva. Legal text is being finalised; this is a test version.',
  whoWhere: 'Your photo and choices may be processed outside India.',
  keptTitle: 'How long it is kept',
  keptRetention: 'Legal text is being finalised; this is a test version.',
  choicesTitle: 'Your choices',
  choicesBody:
    'You can turn this off any time in Account. You can delete anything Tatva AI made in My Tatva AI designs.',
  agree: 'Agree and continue',
  notNow: 'Not now',
  cancelIsNotNow: 'Cancel means not now. Nothing is sent to Tatva AI.', // WEB
  agreeing: 'Saving',
  turnOn: 'Turn on',
  failed: "We couldn't save your choice. Try again.",
} as const;

export const USAGE = {
  plenty: (n: number, reset: string | null) =>
    `${n} Tatva AI designs left this month${reset ? ` · Resets ${reset}` : ''}`,
  low: (n: number) => `${n} left this month`,
  resets: (reset: string) => `Resets ${reset}.`,
} as const;

export const PROGRESS = {
  queued: 'Waiting to start',
  checking: 'Checking the photo',
  making: 'Making it',
  finishing: 'Finishing',
  leave: 'You can leave this page. Come back to Design with Tatva AI to find it.', // WEB: no push on the web
  done: 'done',
} as const;

// Room photo and room reading (room-copy.ts) ---------------------------------------------------

export type PhotoResult = 'good' | RoomPhotoWarning | RoomPhotoRefusal;

export const PHOTO = {
  title: 'Photograph one room',
  lede: 'Stand in the doorway, hold the phone level and let the daylight in. One photo is enough.',
  tips: [
    'Stand at the doorway or a corner',
    'Daylight, or all the lights on',
    'An empty room: no people in the photo',
  ],
  caption: 'JPEG, PNG or WebP, up to 12 MB. Used only for your designs.', // WEB: browsers cannot convert HEIC
  choose: 'Choose photos', // WEB
  chooseHelp: (left: number) =>
    left === 1 ? 'You can add 1 more photo.' : `You can add ${left} more photos.`, // WEB
  uploading: 'Uploading',
  checking: 'Checking the photo',
  reading: 'Reading the room',
  longReading: "Still reading. You can leave this page and we'll keep going.",
  read: 'Read the room', // WEB
  savePhotos: 'Save my photos', // WEB
  useAnyway: 'Use it anyway',
  remove: 'Remove this photo',
  mainView: 'Main view',
  view: (n: number) => `View ${n}`,
  uploadFailed: "The photo didn't upload.",
  uploadFailedBody: 'The connection dropped partway through. Try again.',
  readingFailedTitle: "We couldn't read this photo just now.",
  readingFailedMessage: 'Your photo is saved. Try again.',
  tryAgain: 'Try again',
  savedTitle: 'Your photos are saved',
  savedMessage:
    'Reading rooms is not set up yet. Your photos stay in your account, and you can come back to read the room when it is ready.',
  lowResolution: 'Low resolution. A sharper photo reads better.',
} as const;

export const RESULT: Record<
  PhotoResult,
  { tone: 'success' | 'warning' | 'danger'; title: string; message: string }
> = {
  good: {
    tone: 'success',
    title: 'This photo works.',
    message: 'Two walls and the floor are in view.',
  },
  too_dark: {
    tone: 'warning',
    title: 'This photo is quite dark, so the colours may read wrong.',
    message: 'Turn on the lights or open the curtains and take it again.',
  },
  blurred: {
    tone: 'warning',
    title: 'This photo is blurred.',
    message: 'Hold the phone steady for a moment and take it again.',
  },
  too_close: {
    tone: 'warning',
    title: 'This shows only part of the room.',
    message: 'Step back to the doorway so two walls and the floor are in view.',
  },
  person: {
    tone: 'danger',
    title: "There's a person in this photo.",
    message:
      "To protect their privacy, Tatva doesn't use photos of people. Take one when the room is empty.",
  },
  document: {
    tone: 'danger',
    title: 'This looks like a document, not a room.',
    message: "Tatva doesn't read documents here. Choose a photo of the room.",
  },
  not_a_room: {
    tone: 'danger',
    title: "We couldn't find a room in this photo.",
    message: 'Choose one taken inside the room you want to change.',
  },
  wrong_file: {
    tone: 'danger',
    title: "That file isn't a photo Tatva can read.",
    message: 'JPEG, PNG or WebP, please.',
  },
  too_large: {
    tone: 'danger',
    title: 'That photo is over 12 MB.',
    message: 'A screenshot of it or a smaller copy is fine.',
  },
};

export const READING = {
  title: 'Your room',
  heading: 'What we can see',
  noSize:
    "A reading of your photo, not a survey. We don't measure rooms, so there are no sizes here.",
  room: 'Room',
  furniture: 'Visible furniture',
  palette: 'Palette',
  style: 'Style as it is now',
  lighting: 'Lighting', // WEB
  notes: 'Notes', // WEB
  editedByYou: 'Edited by you',
  unclearTitle: "We're not sure which room this is.",
  unclearMessage: "Tell us and we'll use your answer.",
  coloursUnclear: 'Colours unclear in this light',
  styleUnclear: 'Not clear from this photo',
  none: 'None seen',
  whatNext: 'What next',
  buildBrief: 'Build a brief from this room',
  makeMoodboard: 'Make a moodboard from this room',
  redesignLater: 'Room designs are not switched on yet.',
  readingFailedTitle: "We couldn't read this photo.",
  readingFailedMessage: 'Your photo is saved. Try again, or tell us the room yourself.',
  blockedTitle: "We can't read this photo.",
  blockedMessage:
    "It may show something our service doesn't allow, such as a person or private papers. Try another photo of the room.",
  chooseAnother: 'Choose another photo',
  loading: 'Reading the room',
  roomQuestion: 'Which room is this?',
  saveRoom: 'Save', // WEB
  saveFailed: "We couldn't save that change. Try again.",
} as const;

export const FINDINGS = {
  title: 'What Tatva noticed',
  walls: 'Walls in view',
  openings: 'Doors and windows',
  materials: 'Surfaces',
  none: 'None seen',
  confidence: { high: 'Sure', medium: 'Fairly sure', low: 'Not sure' },
  provenance: (n: number) =>
    n === 1
      ? 'Read from 1 photo. No size yet: a photo cannot measure a room.'
      : `Read from ${n} photos. No size yet: a photo cannot measure a room.`,
  wallsValue: { one: 'One', two: 'Two', three: 'Three', four: 'Four', unclear: 'Hard to tell' },
  opening: {
    door: 'Door',
    window: 'Window',
    archway: 'Archway',
    balcony_door: 'Balcony door',
    ventilator: 'Ventilator',
  },
  surface: {
    floor: 'Floor',
    wall: 'Walls',
    ceiling: 'Ceiling',
    countertop: 'Countertop',
    furniture: 'Furniture',
  },
} as const;

export const ROOMS: { label: string; value: RoomType }[] = [
  { label: 'Living room', value: 'living' },
  { label: 'Bedroom', value: 'bedroom' },
  { label: 'Kitchen', value: 'kitchen' },
  { label: 'Bathroom', value: 'bathroom' },
  { label: 'Dining', value: 'dining' },
  { label: 'Study', value: 'study' },
  { label: 'Pooja', value: 'pooja' },
  { label: 'Balcony', value: 'balcony' },
  { label: 'Other', value: 'other' },
];

const ROOM_NAME: Partial<Record<RoomType, string>> = {
  master_bedroom: 'Main bedroom',
  kids_bedroom: "Children's bedroom",
  foyer: 'Entrance',
  utility: 'Utility',
};

export function roomName(value: RoomType): string {
  return ROOMS.find((r) => r.value === value)?.label ?? ROOM_NAME[value] ?? 'Other';
}

/** "coffee-table" reads "Coffee table" until the vocabulary names come from the API. */
export function slugName(slug: string): string {
  const words = slug.split('-').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Design brief and moodboard (brief-copy.ts) ---------------------------------------------------

export const BRIEF_NEEDS = [
  'More storage',
  'A work-from-home corner',
  'Space for guests',
  'Easy to clean',
  'Safe for children',
  'Easy for elderly parents',
  'A pooja space',
  'Better light',
];

export const BRIEF_TIMES = [
  { label: 'As soon as possible', value: 'as_soon_as_possible' },
  { label: 'In 1 to 3 months', value: 'in_1_to_3_months' },
  { label: 'In 3 to 6 months', value: 'in_3_to_6_months' },
  { label: "Later, I'm planning", value: 'later' },
  { label: 'Not sure', value: 'not_sure' },
] as const;

export const BRIEF = {
  title: 'Design brief',
  room: 'Which room is this for?',
  roomWhy: 'Choose a room to continue.',
  fromReading: 'From your room reading',
  style: 'Which style feels right?',
  styleWhy: 'Choose up to two, or none if you are not sure yet.', // WEB: the phone uses chips
  needs: 'What should the room do for you?',
  needsWhy: 'Choose at least one, or add your own.',
  needOwn: 'Something else the room should do',
  keep: 'What must stay?',
  keepWhy: 'Choose what stays, or "Nothing, start fresh".',
  nothing: 'Nothing, start fresh',
  keepOwn: 'Something that must stay',
  keepLocked: 'Windows, doors and walls are for a professional to assess on site.',
  time: 'When would you like the work done?',
  timeWhy: 'Choose one, or skip.',
  skipTime: 'Skip', // WEB: the "no answer" radio
  write: 'Write my brief',
  writing: 'Writing',
  readingAnswers: 'Reading your answers',
  writingBrief: 'Writing the brief',
  infoBar: 'Made with Tatva AI from your answers. Review before sending.',
  edit: (section: string) => `Edit ${section}`,
  editedByYou: 'Edited by you',
  restore: 'Restore Tatva AI draft',
  save: 'Save', // WEB
  saving: 'Saving', // WEB
  cancel: 'Cancel',
  sent: (date: string) => `Sent ${date}`,
  lockedTitle: 'This version was sent.',
  lockedMessage: 'A change makes a new version. The professional keeps the one you sent.',
  newVersion: 'Edit as a new version',
  makeMoodboard: 'Make a moodboard from this brief',
  failed: "The brief didn't finish. Your answers are saved. Try again.",
  tryAgain: 'Try again',
  blocked:
    "We couldn't write a brief from these answers. Take out phone numbers, addresses or other personal details and try again.",
  changeAnswers: 'Change answers',
  phoneTyped: "Tatva doesn't share phone numbers. Remove it to save this section.",
  saveFailed: "This section wasn't saved. Try again.",
  sendInApp: 'To send this brief to a professional, open it in the Tatva app.', // WEB
  questionsHelp: 'One question per line, up to six.', // WEB
  stylesNone: 'No styles to choose from yet. You can skip this.', // WEB
} as const;

export const BRIEF_SECTIONS = [
  { key: 'summary', title: 'Summary' },
  { key: 'room_today', title: 'The room today' },
  { key: 'direction', title: 'Direction' },
  { key: 'must_keep', title: 'Must keep' },
  { key: 'needs', title: 'What the room needs' },
  { key: 'timeline', title: 'Timeline' },
  { key: 'questions_for_professional', title: 'Questions for the professional' },
] as const;

export const MOODBOARD = {
  title: 'Moodboard',
  tag: 'Made with Tatva AI. A starting point to discuss with a professional.',
  colour: 'Colour',
  materials: 'Materials',
  furniture: 'Furniture direction',
  generating: [
    'Reading your brief',
    'Choosing colours',
    'Choosing materials',
    'Choosing furniture direction',
  ],
  save: 'Save as board',
  saving: 'Saving',
  saved: 'Saved as a private board. Only you can see it until you share it.',
  saveFailed: "The board wasn't saved. Your moodboard is still here. Try again.",
  failed: "The moodboard didn't finish. Your brief is saved. Try again.",
  blocked: "We couldn't make a moodboard from this brief. Edit the brief and try again.",
  tryAgain: 'Try again',
  noImages: 'Colours and words only. No pictures are made for this moodboard.',
  making: 'Making the moodboard', // WEB
} as const;

/** Plain words for an API error code on these pages. */
export const ERRORS = {
  NETWORK: 'You seem to be offline. Check your connection and try again.',
  RATE_LIMITED: 'That was a lot of requests in a short time. Wait a minute and try again.',
  AI_LIMIT_REACHED: "You've used this month's Tatva AI designs.",
  AI_RUN_IN_PROGRESS:
    'Another Tatva AI design is still being made. Wait for it to finish, then try again.',
  AI_CONSENT_REQUIRED: 'Turn on Tatva AI processing first.',
  AI_BRIEF_LOCKED: 'This version was sent. Edit it as a new version.',
  AI_RUN_NOT_FOUND: 'This is no longer available.',
  AI_POLICY_BLOCKED: "We can't work with this. Try a different photo or description.",
  AI_DISABLED: `Tatva AI is paused for now. ${AI_PAUSED_TEXT}`,
  CSRF_REJECTED: 'Your sign-in needs refreshing. Reload the page and try again.',
  SESSION_EXPIRED: 'You were signed out. Sign in again to continue.',
  UNAUTHENTICATED: 'You were signed out. Sign in again to continue.',
  ROLE_REQUIRED: 'These helpers are for homeowners.',
  VALIDATION_FAILED: 'Some details need fixing. Check the fields and try again.',
  FILE_TOO_LARGE: 'That photo is over 12 MB.',
  FILE_TYPE_NOT_ALLOWED: "That file isn't a photo Tatva can read.",
  UNKNOWN: 'Something went wrong. Try again in a moment.',
} as const;

/**
 * ARD 04A: the hub row for the AI Redesign workspace (D-ARD-01). The subtitle is `ws.home.subtitle`
 * from 04-COPY; the badges are the Wall Studio row's words, so both rows read the same.
 */
export const WORKSPACE_HUB_CARD = {
  title: 'Tatva AI Redesign',
  sub: 'Turn a photo of your room into designs you can refine and keep.',
  notOn: 'Not switched on yet',
  ready: 'Ready',
} as const;
