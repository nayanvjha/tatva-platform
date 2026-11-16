import type { RedesignArea, RedesignBudget, RedesignKeep } from '@tatva/contracts';

/** EC-009 copy (spec EC-R-05 setup, EC-R-06 generating, EC-R-07 results). No price, size or brand. */
export const REDESIGN = {
  appBar: 'Redesign',
  setupTitle: 'Redesign this room',
  setupLede: 'Everything has a default. Change what you like, then make the designs.',
  entry: 'Redesign this room',
  entrySub: 'Up to 4 AI designs from your photos',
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
  limit: "You've used your AI designs for now. Your photos are saved.",
  generatingTitle: 'Making your designs',
  stage: {
    queued: 'Waiting to start',
    concept: (i: number, n: number) => `Making design ${i} of ${n}`,
    storing: (i: number, n: number) => `Saving design ${i} of ${n}`,
  },
  notify: "We'll tell you when it's ready. You can leave this screen.",
  resultsTitle: 'Your designs',
  madeWithAi: 'Made with AI',
  notAPlan: 'AI image, not a plan. Sizes and products are not checked.',
  design: (i: number) => `Design ${i}`,
  keepThis: 'Keep this one',
  kept: 'Kept in your designs',
  changePart: 'Change one part',
  tryAgain: 'Change the whole design',
  partTitle: 'Which part?',
  partNote: 'What should change there?',
  partHint:
    "Tatva describes the part to the AI in words, so the edge of the change won't be exact.",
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
  kind: { original: 'Your photo', ai_redesign: 'AI design', copy: 'Copy' } as const,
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
