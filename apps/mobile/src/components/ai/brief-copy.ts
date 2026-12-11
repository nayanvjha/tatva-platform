import type { BriefTimeline, RoomType } from '@tatva/contracts';

/**
 * Copy for AI-05 design brief and AI-06 AI moodboard (TB-3), from prompt 66.5 and 66.6 and the
 * `tatva-ai-homeowner` sheet. The budget step is absent while MVP-D-043 is open (D-TB-24), so the
 * questions are five, not six. Values marked PROPOSED on the sheet are PROPOSED here too.
 */

export const BRIEF_START = {
  title: 'Start from a brief',
  sub: 'Answer a few questions and get a brief you can send to a professional.',
  offline: 'Needs a connection',
  paused: 'Paused for now',
};

/** AI-05 step 1 rooms (sheet `ROOMS`). */
export const BRIEF_ROOMS: { label: string; value: RoomType }[] = [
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

/** AI-05 step 3 needs (sheet `NEEDS`). */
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

/** AI-05 step 5 timeline (sheet `TIME`), PROPOSED options. */
export const BRIEF_TIMES: { label: string; value: BriefTimeline }[] = [
  { label: 'As soon as possible', value: 'as_soon_as_possible' },
  { label: 'In 1 to 3 months', value: 'in_1_to_3_months' },
  { label: 'In 3 to 6 months', value: 'in_3_to_6_months' },
  { label: "Later, I'm planning", value: 'later' },
  { label: 'Not sure', value: 'not_sure' },
];

export const BRIEF = {
  appBar: 'Design brief',
  steps: 5,
  room: 'Which room is this for?',
  roomWhy: 'Choose a room to continue.',
  fromReading: 'From your room reading',
  style: 'Which style feels right?',
  notSure: 'Not sure yet',
  needs: 'What should the room do for you?',
  needsWhy: 'Choose at least one, or add your own.',
  addOwn: 'Add your own',
  needOwnPlaceholder: 'Something else the room should do',
  keep: 'What must stay?',
  keepWhy: 'Choose what stays, or "Nothing, start fresh".',
  nothing: 'Nothing, start fresh',
  keepOwnPlaceholder: 'Something that must stay',
  keepLocked: 'Windows, doors and walls are for a professional to assess on site.',
  time: 'When would you like the work done?',
  timeWhy: 'Choose one, or skip.',
  board: 'Use one of your boards?',
  boardWhy:
    'The brief can read the tags and colours of a board you made. Boards others shared with you are never used.',
  noBoards: 'You have no boards yet. Skip this step.',
  noBoardChosen: 'No board',
  includeNotes: 'Include my notes',
  includeNotesWhy: 'Off unless you tick it. Your notes go to Tatva AI with the board.',
  optionalStep: 'Optional',
  continue: 'Continue',
  skip: 'Skip',
  review: "Here's what we'll use",
  change: 'Change',
  write: 'Write my brief',
  writing: 'Writing',
  needsConnection: 'Needs a connection',
  readingAnswers: 'Reading your answers',
  writingBrief: 'Writing the brief',
  infoBar: 'Made with Tatva AI from your answers. Review before sending.',
  edit: (section: string) => `Edit ${section}`,
  editedByYou: 'Edited by you',
  restore: 'Restore Tatva AI draft',
  done: 'Done',
  cancel: 'Cancel',
  send: 'Send to a professional',
  sending: 'Sending',
  sendTo: 'Send to',
  noConversations: 'Start a conversation with a professional first. Your brief stays here.',
  confirmTitle: (name: string) => `Send this brief to ${name}?`,
  confirmBody: (first: string) =>
    `${first} will see the brief as you've written it, marked Made with Tatva AI, edited by you. Your phone number isn't shared.`,
  confirmSend: 'Send brief',
  sentToast: (name: string) => `Brief sent to ${name}`,
  sent: (date: string) => `Sent ${date}`,
  lockedTitle: 'This version was sent.',
  lockedMessage: 'A change makes a new version. The professional keeps the one you sent.',
  newVersion: 'Edit as a new version',
  makeMoodboard: 'Make a moodboard from this brief',
  moodboardFailed: "The moodboard didn't start. Try again.",
  failed: "The brief didn't finish. Your answers are saved. Try again.",
  tryAgain: 'Try again',
  blocked:
    "We couldn't write a brief from these answers. Take out phone numbers, addresses or other personal details and try again.",
  changeAnswers: 'Change answers',
  sendFailed: "The brief wasn't sent. It's saved here. Try again.",
  phoneTyped: "Tatva doesn't share phone numbers. Remove it to save this section.",
  saveFailed: "This section wasn't saved. Try again.",
  attachLater: 'Attaching a brief to a new enquiry comes later.',
};

/** Section order and headings of the brief (prompt 66.5 "Brief sections"; no budget section). */
export const BRIEF_SECTIONS = [
  { key: 'summary', title: 'Summary' },
  { key: 'room_today', title: 'The room today' },
  { key: 'direction', title: 'Direction' },
  { key: 'must_keep', title: 'Must keep' },
  { key: 'needs', title: 'What the room needs' },
  { key: 'timeline', title: 'Timeline' },
  { key: 'questions_for_professional', title: 'Questions for the professional' },
] as const;

export const BRIEF_CARD = {
  title: 'Design brief',
  open: 'Open brief',
  tag: 'Made with Tatva AI, edited by the homeowner',
  deleted: 'You deleted this brief. The professional still has the copy you sent.',
  hidden: 'This brief is hidden while it is reviewed.',
  report: 'Report this brief',
};

export const MOODBOARD = {
  appBar: 'Moodboard',
  tag: 'Made with Tatva AI. A starting point to discuss with a professional.',
  colour: 'COLOUR',
  materials: 'MATERIALS',
  furniture: 'FURNITURE DIRECTION',
  generating: [
    'Reading your brief',
    'Choosing colours',
    'Choosing materials',
    'Choosing furniture direction',
  ],
  swap: 'Swap',
  swapTitle: (name: string) => `Swap ${name}`,
  keep: (name: string) => `Keep ${name}`,
  swapOne: 'Show another',
  swapFailed: "We couldn't find alternatives just now. Your item is unchanged.",
  remove: 'Remove',
  removed: 'Removed',
  undo: 'Undo',
  save: 'Save as board',
  saving: 'Saving',
  saveNote: 'Saved as a private board. Only you can see it until you share it.',
  saveFailed: "The board wasn't saved. Your moodboard is still here. Try again.",
  failed: "The moodboard didn't finish. Your brief is saved. Try again.",
  blocked: "We couldn't make a moodboard from this brief. Edit the brief and try again.",
  tryAgain: 'Try again',
  noImages: 'Colours and words only. No pictures are made for this moodboard.',
};
