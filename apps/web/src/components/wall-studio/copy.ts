import {
  CHECK_FAILED_TEXT,
  INPUT_REJECTED_TEXT,
  PROVIDER_BAD_REQUEST_TEXT,
  STALE_RUN_TEXT,
  type RedesignBudget,
  type RedesignKeep,
} from '@tatva/contracts';

/**
 * Wall Studio (web "Design your wall") copy. Tatva's own words, written for this flow; the pattern
 * notes are in TATVA-DOCS/35-WALL-STUDIO section 4. No string lives in JSX. No price, number of
 * buyers, review or stock line anywhere: the page only shows what the API returns.
 */

export const WALL = {
  title: 'Design your wall',
  headline: 'Design your wall',
  lead: 'Take a photo of a wall, say what you would like, and see it redesigned.',
  stepsTitle: 'How it works',
  steps: [
    { title: 'Photo', body: 'Take a photo of one wall, upload one, or try a sample wall.' },
    { title: 'A few words', body: 'Say what you have in mind and how much should change.' },
    { title: 'Your designs', body: 'Compare them with your photo, keep one, or refine it.' },
  ],
  start: 'Start',
  honesty: 'Designs are made with Tatva AI. They are ideas to discuss, not plans or measurements.',
  notOnYet: 'Designs are not switched on yet. You can still look around.',
  forHomeowners: 'Design your wall is for homeowners.',
  forHomeownersBody: 'Switch to your homeowner account to use it.',
  back: 'Back to Design with Tatva AI',
} as const;

export const START = {
  title: 'Choose a wall',
  takePhoto: 'Take a photo',
  upload: 'Upload a photo',
  tips: 'Stand back so the whole wall is in view. Daylight works best.',
  samplesTitle: 'Try a sample wall',
  samplesLead: 'Photos owned by Tatva, to see how it works.',
  previewTitle: 'Your wall',
  previewAlt: 'The photo you chose',
  use: 'Use this photo',
  another: 'Choose another',
  small: 'A clearer photo will look better.',
  wrongType: "That file isn't a photo Tatva can read. JPEG, PNG or WebP, please.",
  tooLarge: 'That photo is over 12 MB. A smaller copy is fine.',
  sampleFailed: "We couldn't open that sample. Try another.",
  uploading: 'Sending your photo',
  checking: 'Checking your photo',
  saving: 'Saving your wall',
  uploadFailed: "We couldn't send that photo. Check your connection and try again.",
  checkFailed: "We couldn't check that photo. Try again in a moment.",
  roomsOff: 'Saving wall photos is not switched on yet.',
} as const;

export const SAMPLES = [
  { file: 'living-evening-window.jpg', label: 'Living room wall' },
  { file: 'bedroom-panelled-headboard.jpg', label: 'Bedroom wall' },
  { file: 'living-panelled-cove.jpg', label: 'Panelled wall' },
  { file: 'living-arch-serene.jpg', label: 'Arched living wall' },
] as const;

export const DESIGN = {
  title: 'A few words',
  idea: 'Anything in mind?',
  ideaHelp: 'Optional. A style, a colour, or something you want on the wall.',
  counter: (n: number, max: number) => `${n} of ${max} characters`,
  chipsLabel: 'Add a suggestion',
  chips: ['Minimal', 'More plants', 'Warmer tones', 'Art and frames', 'Shelves', 'Soft lighting'],
  change: 'How much change?',
  budget: {
    refresh: { label: 'Light touch', help: 'Paint, plants and decor.' },
    moderate: { label: 'Some new pieces', help: 'New furniture, rugs and lights too.' },
    makeover: { label: 'Full makeover', help: 'Finishes may change as well.' },
  } satisfies Record<RedesignBudget, { label: string; help: string }>,
  keep: 'Keep these',
  keepHelp: 'Optional. These stay as they are.',
  keepWords: {
    windows: 'Windows',
    doors: 'Doors',
    flooring: 'Floor',
    ceiling: 'Ceiling',
    wall_colour: 'Wall colour',
    existing_furniture: 'My furniture',
    lighting: 'Light fittings',
  } satisfies Record<RedesignKeep, string>,
  count: 'How many designs?',
  make: 'Make my designs',
  making: 'Starting',
  consentTitle: 'Before we start',
  consentBody: 'Tatva needs your agreement before your photo and words go to Tatva AI.',
  consentReview: 'Review Tatva AI consent',
  notOnTitle: 'Designs are not switched on yet',
  notOnBody: 'Your photo is saved. You can come back when designs are ready.',
  another: 'Choose another photo',
  photoAlt: 'Your wall',
} as const;

export const STAGES = [
  'Reading the light on your wall',
  'Planning the pieces',
  'Composing your designs',
] as const;

export const RESULT = {
  title: 'Your designs',
  loading: 'Loading',
  working: 'Making your designs',
  designOf: (n: number, of: number) => `Design ${n} of ${of}`,
  leave: 'You can leave this page. Your designs are saved in your account.',
  tag: 'Made with Tatva AI',
  notPlan: 'Tatva AI image, not a plan',
  before: 'Your photo',
  after: 'Design',
  compare: 'Compare your photo and the design',
  compareHelp: 'Use the arrow keys or drag to compare.',
  variations: 'Designs',
  variation: (n: number) => `Design ${n}`,
  keep: 'Keep this one',
  keeping: 'Keeping',
  kept: 'Kept in your project',
  keepFailed: "We couldn't keep that one. Try again.",
  imageFailed: "We couldn't show this picture. Reload the page to try again.",
  refineTitle: 'Refine',
  refineChips: ['Warmer tones', 'Less busy', 'More plants', 'Different style', 'Add more pieces'],
  refineLabel: 'What should be different?',
  refine: 'Refine this design',
  refining: 'Starting',
  refineNeedsWords: 'Pick a suggestion or write what should change.',
  keepsPhoto: 'Keeps your photo.',
  piecesTitle: 'Pieces in this look',
  noPrices: 'Prices are not shown on Tatva yet.',
  piecesEmpty:
    'The pieces in this design are drawn by Tatva AI. Matching Tatva products will show here when they are listed.',
  piecesFailed: "We couldn't load the pieces right now.",
  failedTitle: "We couldn't make your designs",
  failedBody: 'Something went wrong while making them. Try again in a moment.',
  // ARD 03A: a run J-42 stopped because it stopped moving (`STALE_RUN`, contracts `STALE_RUN_TEXT`).
  staleBody: STALE_RUN_TEXT,
  // ARD 03B: the image service could not take the request, or could not use the photo.
  badRequestBody: PROVIDER_BAD_REQUEST_TEXT,
  inputRejectedBody: INPUT_REJECTED_TEXT,
  // ARD 06: the result did not pass the output checks (`CHECK_FAILED`).
  checkFailedBody: CHECK_FAILED_TEXT,
  blockedTitle: "We can't work with this photo",
  blockedBody: 'Try a different photo of a wall, or different words.',
  emptyTitle: 'No designs came back',
  emptyBody: 'Try again, or choose another photo.',
  loadFailed: "We couldn't load your designs. Check your connection and try again.",
  gone: 'These designs are no longer available.',
  tryAgain: 'Try again',
  another: 'Choose another photo',
} as const;

/** Plain words for the redesign API's error codes; anything else falls back to Tatva AI helpers'. */
export const WALL_ERRORS: Record<string, string> = {
  NETWORK: 'You seem to be offline. Check your connection and try again.',
  AI_LIMIT_REACHED: "You've used this month's Tatva AI designs. You can make more next month.",
  AI_RUN_IN_PROGRESS: 'Another design is still being made. Wait for it to finish, then try again.',
  AI_DISABLED: 'Designs are paused for now. Try again later.',
  NOT_FOUND: "We couldn't find this photo any more. Choose another.",
  AI_RUN_NOT_FOUND: 'These designs are no longer available.',
  RATE_LIMITED: 'That was a lot of requests in a short time. Wait a minute and try again.',
  AI_POLICY_BLOCKED: "We can't work with this. Try a different photo or different words.",
};

/** The card on the Design with AI hub. */
export const WALL_HUB_CARD = {
  title: 'Design your wall',
  sub: 'A photo of one wall and a few words. See it redesigned with Tatva AI.',
  notOn: 'Not switched on yet',
  ready: 'Ready',
} as const;

/** ARD 04A: the hand-off from an old result page into the AI Redesign workspace. */
export const CONTINUE_WORKSPACE = {
  label: 'Continue in Tatva AI Redesign',
  opening: 'Opening Tatva AI Redesign',
  failed: "We couldn't open Tatva AI Redesign. Try again.",
} as const;
