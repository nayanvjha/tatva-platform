/**
 * Copy for agreed milestones (Scenario 2 W4.04, PR-2): PR-04 timeline, PR-04a milestone, PR-12 update,
 * and the milestone parts of PR-02 and PR-11. Rules as `copy.ts` (33-PROJECT-RECORD/02 section 3): a
 * milestone records what two people agreed; an amount reads "Agreed amount" and is a figure written
 * down, never a payment. Dates are written in words; a status is always written, never shown by
 * colour alone. Sentence case. `copy.test.ts` scans this file.
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "12 December 2026" from "2026-12-12"; the text as given when it is not a calendar date. */
export function dateInWords(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

export const MONTH_NAMES = MONTHS;

const times = (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export const MILESTONE = {
  title: 'Milestones',
  detailTitle: 'Milestone',
  tab: 'Milestones',
  open: 'See the milestones',
  openSub: 'The stages you agreed, with dates and photos',
  emptyTitle: 'No milestones yet',
  emptyBodyHome: (first: string) =>
    `Milestones come with an accepted estimate. Ask ${first} to add them to the next version.`,
  emptyBodyPro: 'Add milestones to the estimate. They start once your client accepts it.',
  loading: 'Loading milestones',
  failedTitle: 'Milestones could not load',
  failedBody: 'Check your connection and try again.',
  notFoundTitle: 'This milestone is not available',
  notFoundBody: 'It may have been removed, or it belongs to someone else.',
  frozen: 'You can no longer make changes here',
  frozenBody: 'The milestones stay readable.',
  closed: 'This job is not active, so the milestones are read only.',
  status: {
    planned: 'Planned',
    in_progress: 'In progress',
    submitted: 'Submitted',
    submittedHome: 'Waiting for you to confirm',
    submittedPro: (first: string) => `Waiting for ${first} to confirm`,
    confirmed: 'Confirmed',
    issue_raised: 'Issue raised',
    withdrawn: 'Withdrawn',
  },
  planned: (date: string) => `Planned ${dateInWords(date)}`,
  current: (date: string) => `Now ${dateInWords(date)}`,
  slip: (moves: number, d: number) =>
    d === 0
      ? `Moved ${times(moves)}, same date in all`
      : `Moved ${times(moves)}, ${days(Math.abs(d))} ${d > 0 ? 'later' : 'earlier'} in all`,
  photos: (n: number) => (n === 0 ? 'No photos yet' : `${n} ${n === 1 ? 'photo' : 'photos'}`),
  condition: 'Agreed condition',
  conditionNone: 'No condition was written.',
  agreedAmount: 'Agreed amount',
  agreedAmountNote: 'A figure you both agreed. Tatva does not collect or hold money.',
  stage: (n: number) => `Stage ${n}`,
  // PR-04a
  photosTitle: 'Photos',
  photoChecking: 'Photo being checked',
  photoBy: (who: string) => `Added by ${who}`,
  byYou: 'you',
  formerMember: 'a former member',
  noteTitle: 'Note',
  historyTitle: 'Date history',
  historyNone: 'The date has not moved.',
  moved: (from: string, to: string, reason: string) =>
    `Moved from ${dateInWords(from)} to ${dateInWords(to)}: ${reason}`,
  movedOn: (day: string) => `Recorded ${day}`,
  confirm: 'Confirm milestone',
  confirmTitle: 'Confirm this milestone?',
  approvalSubject: (title: string) => `Milestone: ${title}`,
  confirming: 'Confirming',
  notYet: 'Not yet',
  confirmedToast: 'Milestone confirmed',
  confirmedOn: (day: string) => `Confirmed ${day}`,
  submittedOn: (day: string) => `Submitted ${day}`,
  startedOn: (day: string) => `Started ${day}`,
  // PR-12
  start: 'Start milestone',
  startedToast: 'Milestone started',
  addPhoto: 'Add photo',
  addPhotoTitle: 'Add a photo',
  takePhoto: 'Take a photo',
  choosePhoto: 'Choose from your photos',
  caption: 'Caption (optional)',
  captionHint: 'For example, wall cabinets fixed',
  sendPhoto: 'Add this photo',
  sendingPhoto: 'Adding',
  photoAdded: 'Photo added',
  photoFailed: 'The photo was not added. Try again; it is kept on this screen.',
  photosDenied: 'Allow Tatva to use your camera or photos in Settings to add a photo.',
  submit: 'Submit for confirmation',
  submitTitle: 'Submit this milestone?',
  submitBody: (first: string) =>
    `${first} is asked to confirm that it is done as agreed. Add photos first so ${first} can see the work.`,
  note: 'Note (optional)',
  noteHint: 'What was done, in a line or two',
  submitting: 'Submitting',
  submittedToast: (first: string) => `Sent to ${first} to confirm.`,
  move: 'Move date',
  moveTitle: 'Move the date',
  moveBody: (first: string) => `${first} is told the new date and your reason.`,
  newDate: 'New date',
  reason: 'Reason',
  reasonHint: 'For example, the laminate delivery is late by a week',
  reasonHelp: 'Write at least 5 characters. No phone numbers or links.',
  reasonShort: 'Write at least 5 characters.',
  sameDate: 'Pick a date other than the current one.',
  moving: 'Moving',
  movedToast: 'Date moved',
  remind: (first: string) => `Remind ${first}`,
  reminded: (first: string) => `${first} was reminded.`,
  keep: 'Keep as it is',
  // Errors
  stateChanged: 'This milestone changed meanwhile. It now shows what is current.',
  rateLimited: 'You can remind once a day for each milestone.',
  blocked: 'Remove phone numbers and links. Share them in the chat instead.',
  failed: 'That did not go through. Try again.',
  offline: 'You are offline. Connect to make changes.',
  // Date field
  day: 'Day',
  month: 'Month',
  year: 'Year',
  dateError: 'Enter a real date, for example 12 December 2026.',
  datePreview: (date: string) => `Reads as ${dateInWords(date)}`,
  // PR-11 and PR-02
  section: 'Milestones',
  sectionHelp: (first: string) =>
    `Stages ${first} confirms as the work goes. Optional. Kept in date order.`,
  add: 'Add milestone',
  edit: 'Edit milestone',
  remove: 'Remove milestone',
  save: 'Save milestone',
  fieldTitle: 'What is done at this stage',
  fieldTitleHint: 'For example, kitchen cabinets installed',
  fieldTitleNeeded: 'Say what this stage is.',
  fieldDate: 'Planned date',
  fieldCondition: 'Agreed condition (optional)',
  fieldConditionHint: 'For example, all shutters aligned and handles fitted',
  fieldAmount: 'Agreed amount in rupees (optional)',
  fieldAmountHelp: 'A figure you both agree for this stage. Leave empty for none.',
  fieldAmountError: 'Enter the amount in rupees, for example 40,000.',
  datePast: 'Pick today or a later date.',
  overTotal: 'The agreed amounts add up to more than the estimate total. Lower one to send.',
  outOfOrder: 'Keep the planned dates in order to send.',
  fixMilestones: 'Fix the milestones to send',
  datePastSend: 'A planned date is before today. Edit that milestone to today or later to send.',
  listed: (n: number) => `${n} ${n === 1 ? 'milestone' : 'milestones'}`,
};
