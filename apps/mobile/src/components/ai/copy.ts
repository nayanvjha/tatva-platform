import {
  AI_PAUSED_TEXT,
  CHECK_FAILED_TEXT,
  INPUT_REJECTED_TEXT,
  PROVIDER_BAD_REQUEST_TEXT,
  PROVIDER_DOWN_TEXT,
  PROVIDER_DOWN_TITLE,
  STALE_RUN_TEXT,
  aiFailureOfError,
  aiFailureOfRun,
  type AiCapability,
  type AiFailureKind,
  type AiFeedback,
} from '@tatva/contracts';

/**
 * ARD 03A and 03B: the specific words for run error codes that have their own member copy (the same
 * on web); null means the screen's general failure message.
 */
export function runErrorText(code: string | null | undefined): string | null {
  if (code === 'STALE_RUN') return STALE_RUN_TEXT;
  if (code === 'PROVIDER_BAD_REQUEST') return PROVIDER_BAD_REQUEST_TEXT;
  if (code === 'INPUT_REJECTED') return INPUT_REJECTED_TEXT;
  if (code === 'CHECK_FAILED') return CHECK_FAILED_TEXT;
  // MVP-T46: the shared table decides provider down and timed out; never the general words.
  const kind = aiFailureOfRun(code);
  if (kind === 'provider_down') return aiStateLine('provider_down');
  if (kind === 'timed_out') return aiStateLine('timed_out');
  return null;
}

/**
 * AI surface copy (MB-8 T17). Sources: `DESIGN/01-DESIGN-PROMPTS/21-AI/68-AI-SYSTEM-PATTERNS-PROMPTS.md`
 * (68.1 AI-10, 68.2 AI-11, 68.3 AITag, 68.4 AIConsentSheet, 68.5 GenerationProgress, 68.6
 * UsageMeter, 68.10 refusals, 68.12 alt text) and `66-AI-HOMEOWNER-PROMPTS.md` (66.1 AI-01). The
 * design file marks its own strings `[PROPOSED]`; lines marked PROPOSED here are ones the files do
 * not give word for word and the app had to complete. Counsel lines say the legal text is being
 * finalised until counsel's notice replaces them (EC-003: no `[COUNSEL]` placeholder is shown). No string lives in JSX.
 */

export const AI_TAG = 'Made with Tatva AI';
/** 68.12: every generated image's accessible name begins with this. */
export const AI_ALT_PREFIX = 'Made with Tatva AI.';
export const aiAlt = (description: string) => `${AI_ALT_PREFIX} ${description}`.trim();

// ---------------------------------------------------------------------------------------------
// AI-11 states (68.2), all 23 in the table's order

export type AiStateName =
  | 'consent_needed'
  | 'consent_declined'
  | 'uploading'
  | 'checking_photo'
  | 'unclear_photo'
  | 'photo_refused'
  | 'generating'
  | 'taking_longer'
  | 'background_complete'
  | 'partial_results'
  | 'cancelled'
  | 'failed'
  | 'timed_out'
  /** ARD 03A: J-42 stopped a run that stopped moving (`STALE_RUN`); its use was returned. */
  | 'stale_run'
  | 'content_policy'
  | 'validation_removed'
  | 'limit_low'
  | 'limit_reached'
  | 'offline'
  | 'service_paused'
  | 'input_too_long'
  | 'empty_output'
  | 'account_restricted'
  | 'consent_withdrawn'
  /** EC-003 (D-EC-02, spec 7.5): ON, but no real AI provider is configured; never a made-up answer. */
  | 'not_set_up'
  /** MVP-T46: the outside service failed (`PROVIDER_UNAVAILABLE`, `PROVIDER_RATE_LIMITED`). */
  | 'provider_down';

export type AiStateAction =
  | 'agree'
  | 'not_now'
  | 'continue_without_ai'
  | 'turn_on'
  | 'cancel'
  | 'retake'
  | 'choose_another'
  | 'notify_me'
  | 'open_result'
  | 'try_again'
  | 'dismiss'
  | 'start_again'
  | 'write_myself'
  | 'browse_ideas'
  | 'see_details'
  | 'turn_on_again'
  | 'find_professionals';

export const AI_ACTION_LABEL: Record<AiStateAction, string> = {
  agree: 'Agree and continue',
  not_now: 'Not now',
  continue_without_ai: 'Continue without Tatva AI',
  turn_on: 'Turn on',
  cancel: 'Cancel',
  retake: 'Retake',
  choose_another: 'Choose another',
  notify_me: 'Notify me',
  open_result: 'Open', // PROPOSED: 68.2 says "Opens the result"
  try_again: 'Try again',
  dismiss: 'Dismiss',
  start_again: 'Start again',
  write_myself: 'Write it myself',
  browse_ideas: 'Browse ideas',
  see_details: 'See details',
  turn_on_again: 'Turn on again',
  find_professionals: 'Find professionals',
};

export type AiStateIcon =
  | 'consent'
  | 'info'
  | 'upload'
  | 'scan'
  | 'image-off'
  | 'shield'
  | 'progress'
  | 'clock'
  | 'bell'
  | 'circle-alert'
  | 'x'
  | 'shield-alert'
  | 'eraser'
  | 'gauge'
  | 'wifi-off'
  | 'pause-circle'
  | 'field'
  | 'restricted';

export type AiStateTone = 'info' | 'warning' | 'danger' | 'neutral';

export interface AiStateVars {
  /** Upload percentage, only ever for the upload stage (68.5). */
  percent?: number;
  /** The stage line for "Generating". */
  stage?: string;
  /** Concepts ready and asked for ("2 of 3 directions are ready"). */
  ready?: number;
  total?: number;
  /** Uses left, the input limit, or the uses a cancel did not take, per state. */
  n?: number;
  /** "Sun 1 Nov 2026". */
  resetDate?: string;
  /** 68.10 refusal case for "Blocked by content policy". */
  policy?: AiRefusal;
}

export type AiRole = 'homeowner' | 'professional';

export interface AiStateCopy {
  trigger: string;
  icon: AiStateIcon;
  tone: AiStateTone;
  /** Null where the table says "n/a" (the inline field error has no title). */
  title: string | null;
  body: string | null;
  actions: AiStateAction[];
}

// 68.10 refusal copy, keyed by case.
export type AiRefusal =
  'people' | 'document' | 'not_room' | 'unsafe' | 'imitation' | 'figures' | 'abusive_sources';

export const AI_REFUSAL: Record<AiRefusal, { body: string; actions: AiStateAction[] }> = {
  people: {
    body: 'This photo includes a person. We only send photos of rooms. Choose another photo.',
    actions: ['choose_another', 'continue_without_ai'], // PROPOSED actions: 68.10 names none
  },
  document: {
    body: "This looks like a document. We don't send documents to Tatva AI.",
    actions: ['choose_another', 'continue_without_ai'], // PROPOSED actions
  },
  not_room: {
    body: "We couldn't find a room in this photo. Try a photo that shows the whole room.",
    actions: ['choose_another', 'continue_without_ai'], // PROPOSED actions
  },
  unsafe: {
    body: "We can't work with this. Try a different photo or description.",
    actions: ['choose_another', 'continue_without_ai'], // PROPOSED actions
  },
  imitation: {
    body: "We can't copy a named designer's or brand's work. Describe the style you like instead.",
    actions: ['continue_without_ai'], // PROPOSED actions
  },
  figures: {
    body: "Tatva AI doesn't give prices, measurements or recommend professionals. You can ask professionals directly.",
    actions: ['find_professionals'],
  },
  abusive_sources: {
    body: "Some of the messages you chose can't be sent to Tatva AI. Untick them or write this yourself.",
    actions: ['write_myself'], // PROPOSED actions
  },
};

/** The order of the 68.2 table. */
export const AI_STATE_NAMES: readonly AiStateName[] = [
  'consent_needed',
  'consent_declined',
  'uploading',
  'checking_photo',
  'unclear_photo',
  'photo_refused',
  'generating',
  'taking_longer',
  'background_complete',
  'partial_results',
  'cancelled',
  'failed',
  'timed_out',
  'stale_run',
  'content_policy',
  'validation_removed',
  'limit_low',
  'limit_reached',
  'offline',
  'service_paused',
  'input_too_long',
  'empty_output',
  'account_restricted',
  'consent_withdrawn',
  'not_set_up',
  'provider_down',
];

/** The 68.2 table, exact copy; `{...}` parts are filled by `aiStateCopy`. */
export function aiStateCopy(
  name: AiStateName,
  vars: AiStateVars = {},
  role: AiRole = 'homeowner',
): AiStateCopy {
  const pro = role === 'professional';
  switch (name) {
    case 'consent_needed':
      // The body is the AIConsentSheet itself (68.4).
      return {
        trigger: 'First Tatva AI use',
        icon: 'consent',
        tone: 'neutral',
        title: 'Before we use Tatva AI',
        body: null,
        actions: ['agree', 'not_now'],
      };
    case 'consent_declined':
      return {
        trigger: '"Not now"',
        icon: 'info',
        tone: 'info',
        title: 'Tatva AI is off for this',
        body: 'You can do this yourself, or turn on Tatva AI processing later in Account.',
        actions: ['continue_without_ai', 'turn_on'],
      };
    case 'uploading':
      return {
        trigger: 'Photo sending',
        icon: 'upload',
        tone: 'neutral',
        title: 'Uploading your photo',
        body: vars.percent === undefined ? null : `${Math.round(vars.percent)}%`,
        actions: ['cancel'],
      };
    case 'checking_photo':
      return {
        trigger: 'Server quality check',
        icon: 'scan',
        tone: 'neutral',
        title: 'Checking the photo',
        body: 'Making sure the room is clear enough to work with.',
        actions: ['cancel'],
      };
    case 'unclear_photo':
      return {
        trigger: 'Too dark, blurred, not a room',
        icon: 'image-off',
        tone: 'warning',
        title: 'This photo is hard to read',
        body: 'Try again in daylight, from a corner, with the whole room in view.',
        actions: ['retake', 'choose_another'],
      };
    case 'photo_refused':
      return {
        trigger: 'Person, face, document or ID detected',
        icon: 'shield',
        tone: 'neutral',
        title: "We can't use this photo",
        body: 'Photos with people or documents are not sent to Tatva AI. Choose a photo of the room only.',
        actions: ['choose_another'],
      };
    case 'generating':
      return {
        trigger: 'Running',
        icon: 'progress',
        tone: 'neutral',
        title: 'Making three directions',
        body: vars.stage
          ? `${vars.stage}. You can leave this screen.`
          : 'You can leave this screen.',
        actions: ['cancel'],
      };
    case 'taking_longer':
      return {
        trigger: 'Past the expected time',
        icon: 'clock',
        tone: 'neutral',
        title: 'This is taking longer than usual',
        body: "We'll keep going and notify you when it's ready.",
        actions: ['notify_me', 'cancel'],
      };
    case 'background_complete':
      return {
        trigger: 'Left the screen',
        icon: 'bell',
        tone: 'neutral',
        title: 'Your redesign is ready',
        body: 'Open Tatva to see it.', // the NTF-67 notice body (contracts AI_COMPLETION_NOTICE)
        actions: ['open_result'],
      };
    case 'partial_results':
      return {
        trigger: 'Some variants failed',
        icon: 'circle-alert',
        tone: 'warning',
        title: `${vars.ready ?? 2} of ${vars.total ?? 3} directions are ready`,
        body: "One didn't work. Try it again or carry on with these.",
        actions: ['try_again', 'dismiss'],
      };
    case 'cancelled':
      return {
        trigger: 'Person tapped Cancel',
        icon: 'x',
        tone: 'neutral',
        title: 'Stopped',
        // The second sentence waits on the limits rule; it never shows an invented number.
        body:
          vars.n === undefined
            ? 'Nothing was made.'
            : `Nothing was made. This didn't use one of your ${vars.n}.`,
        actions: ['start_again'],
      };
    case 'failed':
      return {
        trigger: 'Service error',
        icon: 'circle-alert',
        tone: 'danger',
        title: "That didn't work",
        body: "We couldn't make this. Your photo and choices are kept.",
        actions: ['try_again', 'continue_without_ai'],
      };
    case 'timed_out':
      return {
        trigger: 'No response in time',
        icon: 'clock',
        tone: 'danger',
        title: 'No response from Tatva AI',
        body: 'Your choices are kept. Try again in a few minutes.',
        actions: ['try_again'],
      };
    case 'stale_run':
      return {
        trigger: 'Stopped after it stopped moving',
        icon: 'clock',
        tone: 'danger',
        title: "That didn't work",
        body: STALE_RUN_TEXT,
        actions: ['try_again'],
      };
    case 'content_policy': {
      const refusal = AI_REFUSAL[vars.policy ?? 'unsafe'];
      return {
        trigger: 'Policy refusal',
        icon: 'shield-alert',
        tone: 'neutral',
        title: null,
        body: refusal.body,
        actions: refusal.actions,
      };
    }
    case 'validation_removed':
      return {
        trigger: 'Output had prices, measurements or added facts',
        icon: 'eraser',
        tone: 'warning',
        title: 'We removed part of the result',
        body: "It included figures we don't allow Tatva AI to give, such as prices or measurements.",
        actions: ['dismiss'],
      };
    case 'limit_low':
      return {
        trigger: '2 or fewer left',
        icon: 'gauge',
        tone: 'warning',
        title: `${vars.n ?? 2} left this month`,
        body: vars.resetDate ? `Resets ${vars.resetDate}.` : null,
        actions: [],
      };
    case 'limit_reached':
      return {
        trigger: '0 left',
        icon: 'gauge',
        tone: 'neutral',
        title: "You've used this month's Tatva AI designs",
        body: [
          vars.resetDate ? `You can make more after ${vars.resetDate}.` : null,
          pro
            ? 'You can still write it yourself.'
            : 'You can still save ideas, build boards and message professionals.',
        ]
          .filter(Boolean)
          .join(' '),
        actions: [pro ? 'write_myself' : 'browse_ideas'],
      };
    case 'offline':
      return {
        trigger: 'No connection',
        icon: 'wifi-off',
        tone: 'neutral',
        title: "You're offline",
        body: 'Connect to use Tatva AI. Your photo and choices are kept here.',
        actions: [],
      };
    case 'service_paused':
      return {
        trigger: 'Tatva AI was turned off',
        icon: 'pause-circle',
        tone: 'info',
        title: 'Tatva AI is paused for now',
        // MVP-T46: true for the kill switch and the monthly spend cap alike.
        body: AI_PAUSED_TEXT,
        actions: ['continue_without_ai'],
      };
    case 'input_too_long':
      return {
        trigger: 'Over the input limit',
        icon: 'field',
        tone: 'danger',
        title: null,
        body: `Shorten this to ${vars.n ?? '{n}'} characters to continue.`,
        actions: [],
      };
    case 'empty_output':
      return {
        trigger: 'Model returned nothing usable',
        icon: 'circle-alert',
        tone: 'neutral',
        title: 'Nothing came back',
        body: 'Try again with a little more detail.',
        actions: ['try_again'],
      };
    case 'account_restricted':
      return {
        trigger: 'Suspended',
        icon: 'restricted',
        tone: 'neutral',
        title: "Tatva AI isn't available on a suspended account",
        body: 'You can still read your messages.',
        actions: ['see_details'],
      };
    case 'not_set_up':
      return {
        trigger: 'On, but no AI provider key (D-EC-02)',
        icon: 'info',
        tone: 'neutral',
        title: 'Not set up yet',
        body: "Tatva AI designs aren't switched on for this test version yet. Your photo and choices are saved, and you can continue as soon as it's ready.",
        actions: ['continue_without_ai'],
      };
    case 'provider_down':
      return {
        trigger: 'The outside service failed',
        icon: 'wifi-off',
        tone: 'danger',
        title: PROVIDER_DOWN_TITLE,
        body: PROVIDER_DOWN_TEXT,
        actions: ['try_again'],
      };
    case 'consent_withdrawn':
      return {
        trigger: 'Turned off in Account',
        icon: 'info',
        tone: 'info',
        title: 'Tatva AI processing is off',
        body: 'Your past Tatva AI designs stay until you delete them.',
        actions: ['turn_on_again'],
      };
  }
}

/**
 * MVP-T46: an error answer from any Tatva AI capability as its AI-11 state, from the one shared table
 * in contracts (`aiFailureOfError`), so every screen and the web say the same thing. Null when the
 * error is not a Tatva AI failure (the screen keeps its own words).
 */
const FAILURE_STATE: Record<AiFailureKind, AiStateName> = {
  limit_reached: 'limit_reached',
  paused: 'service_paused',
  refused: 'content_policy',
  timed_out: 'timed_out',
  provider_down: 'provider_down',
  not_set_up: 'not_set_up',
};

export function aiStateForError(
  err: unknown,
): { state: AiStateName; resetAt: string | null } | null {
  if (!err || typeof err !== 'object' || typeof (err as { code?: unknown }).code !== 'string')
    return null;
  const e = err as { status?: number; code: string; details?: Record<string, unknown> | null };
  const f = aiFailureOfError(e);
  if (!f) return null;
  return {
    state: FAILURE_STATE[f.kind],
    resetAt: f.kind === 'limit_reached' ? f.resetAt : null,
  };
}

/**
 * MVP-T46: a request error's shared Tatva AI words as one line, or null when the error is not a
 * Tatva AI failure (the screen keeps its own words).
 */
export function aiFailureLine(err: unknown, role: AiRole = 'homeowner'): string | null {
  const s = aiStateForError(err);
  return s ? aiStateLine(s.state, role) : null;
}

/** MVP-T46: a state's words as one line, for screens that show an error as a single banner. */
export function aiStateLine(state: AiStateName, role: AiRole = 'homeowner'): string {
  const c = aiStateCopy(state, {}, role);
  return [c.title, c.body].filter(Boolean).join('. ');
}

// ---------------------------------------------------------------------------------------------
// AIConsentSheet (68.4)

export const CONSENT = {
  title: 'Before we use Tatva AI',
  sentTitle: 'What is sent',
  sentHomeowner: 'The photo you choose and the choices you make.',
  sentProfessional: 'Only the messages, boards and notes you choose for each draft.',
  sentNever: 'Photos with people or documents are not sent.',
  proClients:
    "Your clients' messages you choose are sent too. Tatva's notice to homeowners covers this.",
  whoTitle: 'Who processes it',
  // EC-003 (001 section 4, spec EC-X-02): no "[COUNSEL]" placeholder reaches a member. Until counsel's
  // text exists these say plainly that the legal text is being finalised (D-EC-03 for the location).
  whoProvider:
    'An outside AI service chosen by Tatva. Legal text is being finalised; this is a test version.',
  whoWhere: 'Your photo and choices may be processed outside India.',
  keptTitle: 'How long it is kept',
  keptRetention: 'Legal text is being finalised; this is a test version.',
  keptUnkept: (n: number | null) =>
    n === null ? null : `Results you don't keep are removed after ${n} days.`,
  choicesTitle: 'Your choices',
  choicesBody:
    'You can turn this off any time in Account. You can delete anything Tatva AI made in My Tatva AI designs.',
  readNotice: 'Read the full notice',
  agree: 'Agree and continue',
  notNow: 'Not now',
  onSince: (date: string) => `Tatva AI processing is on since ${date}`,
  turnOff: 'Turn off Tatva AI processing',
  withdrawTitle: 'Turn off Tatva AI processing?',
  withdrawBody:
    "You won't be able to use Tatva AI designs or drafts. What was already made stays until you delete it.",
  withdrawCancel: 'Cancel',
  withdrawConfirm: 'Turn off',
  withdrawing: 'Turning off', // PROPOSED
  agreeing: 'Saving', // PROPOSED
  offline: 'Connect to continue',
  failed: "We couldn't save your choice. Try again.", // PROPOSED
} as const;

// ---------------------------------------------------------------------------------------------
// GenerationProgress (68.5) and UsageMeter (68.6)

export const PROGRESS = {
  uploading: 'Uploading your photo',
  checking: 'Checking the photo',
  making: 'Making the directions',
  finishing: 'Finishing',
  queued: 'Waiting to start', // PROPOSED: 68.5 names no queued stage
  of: (n: number, m: number) => `${n} of ${m}`,
  uploadValue: (p: number) => `Uploading, ${Math.round(p)} percent`,
  leave: "You can leave this screen. We'll notify you when it's ready.",
  cancel: 'Cancel',
  done: 'done', // PROPOSED: screen reader suffix for a completed stage
} as const;

export const USAGE = {
  plenty: (n: number, kind: 'designs' | 'drafts', reset: string | null) =>
    `${n} Tatva AI ${kind} left this month${reset ? ` · Resets ${reset}` : ''}`,
  low: (n: number) => `${n} left this month`,
  resets: (reset: string) => `Resets ${reset}.`,
} as const;

// ---------------------------------------------------------------------------------------------
// AI-01 (66.1) and AI-10 (68.1)

export const HUB = {
  title: 'Design with Tatva AI',
  eyebrow: 'Design with Tatva AI',
  headline: 'See your room another way.',
  lead: 'Show Tatva a photo of your room. Get concepts to discuss with a verified professional.',
  honesty:
    "Concepts are not plans. Tatva doesn't measure rooms, price work or choose a professional for you.",
  myDesigns: 'My Tatva AI designs',
  myDesignsPro: 'My Tatva AI designs and drafts',
  declinedBanner:
    'You chose not to use Tatva AI processing. Everything else on Tatva works as before.',
  reviewConsent: 'Review Tatva AI consent',
  statusFailed: "We couldn't check Tatva AI right now. Try again.", // PROPOSED
} as const;

export const HISTORY = {
  titleHomeowner: 'My Tatva AI designs',
  titleProfessional: 'My Tatva AI designs and drafts',
  filterAll: 'All',
  notKept: 'Not kept yet',
  kept: 'Kept',
  keep: 'Keep',
  discard: 'Discard',
  delete: 'Delete',
  underReview: 'Under review',
  keptToast: 'Kept.',
  discardedToast: 'Discarded.',
  deletedToast: 'Deleted.',
  undo: 'Undo',
  deleteBody:
    "It will be removed from your Tatva AI designs. Copies you shared stay in those conversations, labelled Made with Tatva AI. This can't be undone.", // PROPOSED: 68.1 edge case without the board and person counts
  deleteCancel: 'Cancel',
  deleteFailed: "Couldn't delete. Nothing was removed. Try again.",
  keepFailed: "Couldn't keep this. Try again.", // PROPOSED
  emptyTitle: 'Nothing made with Tatva AI yet',
  emptyHomeowner: 'Redesigns, briefs and moodboards you make appear here.',
  emptyProfessional: 'Drafts you make from your conversations appear here.',
  emptyActionHomeowner: 'Design with Tatva AI',
  emptyActionProfessional: 'Open messages',
  filterEmpty: (label: string) => `No ${label.toLowerCase()} yet.`, // 68.1 gives "No quotations yet."
  showAll: 'Show all',
  loadFailedTitle: "We couldn't load your Tatva AI designs", // PROPOSED split of the 68.1 line
  loadFailedBody: 'Check your connection and try again.',
  cachedBanner: "Couldn't refresh. Showing what we last loaded.",
  retry: 'Retry',
  offlineReason: "You're offline. Connect to make changes.",
  withdrawnBanner:
    "You've turned off Tatva AI processing. You can still see and delete what was made.",
  turnOnAgain: 'Turn on again',
  consentLink: 'Tatva AI processing and your data',
} as const;

export const deleteTitle = (noun: string) => `Delete this ${noun}?`;

/** Filter chips per role (68.1 LAYOUT); each maps to one capability. */
export const HISTORY_FILTERS: Record<AiRole, { label: string; capability: AiCapability }[]> = {
  homeowner: [
    { label: 'Redesigns', capability: 'room_redesign' },
    { label: 'Room readings', capability: 'room_analysis' },
    { label: 'Briefs', capability: 'design_brief' },
    { label: 'Moodboards', capability: 'moodboard' },
  ],
  professional: [
    { label: 'Client briefs', capability: 'pro_brief' },
    { label: 'Quotations', capability: 'boq_draft' },
    { label: 'Updates', capability: 'client_update' },
  ],
};

/** Item names per capability: the row title and the noun in "Delete this redesign?". */
export const CAPABILITY_NAME: Record<AiCapability, { title: string; noun: string }> = {
  room_redesign: { title: 'Redesign', noun: 'redesign' },
  room_analysis: { title: 'Room reading', noun: 'room reading' },
  design_brief: { title: 'Design brief', noun: 'brief' },
  moodboard: { title: 'Tatva AI moodboard', noun: 'moodboard' },
  pro_brief: { title: 'Client brief', noun: 'brief' },
  boq_draft: { title: 'Quotation', noun: 'quotation draft' },
  client_update: { title: 'Client update', noun: 'update' },
  design_assistant: { title: 'Design assistant', noun: 'conversation' },
  // DS-042 (D-DS-200): the Design Studio capabilities (web Studio, switched off). Named here only
  // because the map covers every capability; no phone screen lists them.
  plan_brief: { title: 'Plan brief', noun: 'brief' },
  plan_edit: { title: 'Plan assistant', noun: 'conversation' },
  plan_explain: { title: 'Plan explanations', noun: 'explanation' },
  plan_render: { title: 'Plan render', noun: 'render' },
  // ARD 03A (0066): the AI Redesign engine steps, named only because the map covers every
  // capability; all switched off and no phone screen lists them yet.
  reference_analysis: { title: 'Reference picture', noun: 'reference reading' },
  design_spec: { title: 'Design brief', noun: 'design brief' },
  room_edit: { title: 'Room edit', noun: 'edit' },
  room_segment: { title: 'Room selection', noun: 'selection' },
  design_turn: { title: 'Redesign chat', noun: 'message' },
  room_check: { title: 'Design check', noun: 'check' },
  spatial_explain: { title: 'Spatial explanations', noun: 'explanation' },
  // G-11: the image engine capabilities (G-18's video value too).
  image_generate: { title: 'New picture', noun: 'picture' },
  image_outpaint: { title: 'Extend picture', noun: 'picture' },
  image_enhance: { title: 'Improve picture', noun: 'picture' },
  image_upscale: { title: 'Enlarge picture', noun: 'picture' },
  image_to_video: { title: 'Video', noun: 'video' },
  // AI3-09: the furniture spec.
  furniture_spec: { title: 'Furniture spec', noun: 'spec' },
  // AHS-P02.7: furniture part model proposals.
  part_model: { title: 'Furniture parts', noun: 'proposal' },
};

/**
 * Design parity P2.7 (screens 042-043): Tatva AI credits. Credits are counted, never priced in
 * rupees (D-EC-0601); no buy or top-up (MVP-D-002). Kind words match the web credits page.
 */
export const CREDITS = {
  title: 'Tatva AI credits',
  hubRow: 'Tatva AI credits',
  balance: 'Balance',
  held: 'Held by runs going now',
  ready: 'Ready to use',
  entries: 'Entries',
  empty: 'Nothing yet.',
  off: 'Tatva AI does not use credits at the moment.',
  refresh: 'Refresh',
  showMore: 'Show more',
  offlineTitle: "You're offline.",
  offlineBody: (time: string) => `Showing what was last read, at ${time}.`,
  cachedTitle: "Couldn't refresh.",
  offlineRefresh: "You're offline. Try again when connected",
  loadFailedTitle: "We couldn't load your Tatva AI credits",
  loadFailedBody: 'Check your connection and try again.',
  kind: {
    grant: 'Added by Tatva support',
    revoke: 'Taken back by Tatva support',
    starter: 'Starter credits',
    charge: 'Used',
    refund: 'Given back',
  },
  pill: {
    grant: (n: number) => `Added ${n}`,
    revoke: (n: number) => `Taken back ${n}`,
    starter: (n: number) => `Added ${n}`,
    charge: (n: number) => `Used ${n}`,
    refund: (n: number) => `Given back ${n}`,
  },
  openRun: 'Opens it in My Tatva AI designs',
} as const;

/**
 * Design parity P2.8 (screens 052, 059): feedback on one Tatva AI result. One label per
 * `AiFeedback` value; 052's "It changed too much" has no value in the enum, so it is not offered.
 */
export const FEEDBACK = {
  problemTitle: 'What is wrong?',
  usefulTitle: 'Was this useful?',
  useful: 'Feedback',
  sentLine: 'Feedback sent. Change it',
  send: 'Send',
  pickOne: 'Pick one reason.',
  offline: "You're offline. Try again when connected.",
  failed: "Couldn't send. Nothing was lost. Try again.",
  noteLabel: 'Anything else',
  noteLabelUseful: 'What was wrong?',
  notePlaceholder: 'A short note',
  thanks: 'Thanks. Your note was sent.',
  reason: {
    liked: 'This is good',
    wrong_room: 'It is not my room',
    changed_structure: 'The shape or windows moved',
    wrong_style: 'Not the style I asked for',
    low_quality: 'Not good enough',
    other: 'Something else',
  } satisfies Record<AiFeedback, string>,
} as const;

export const ACCOUNT_ROWS = {
  processing: 'Tatva AI processing',
  designs: 'My Tatva AI designs',
  designsPro: 'My Tatva AI designs and drafts',
} as const;

/** `/ai/designs/{id}` (prompt 70.10, A1): the link for one AI design. */
export const DESIGN_LINK = {
  loading: 'Opening your Tatva AI design',
  signIn: 'Sign in to see your Tatva AI design', // PROPOSED
  gone: 'This is no longer available.',
  goneBody: 'It may have been deleted, or it belongs to another account.', // PROPOSED
  goTo: 'Go to My Tatva AI designs', // PROPOSED, the 70.10 "Go to {parent}" pattern
  failed: "We couldn't open this Tatva AI design", // PROPOSED
  failedBody: 'Check your connection and try again.',
} as const;
