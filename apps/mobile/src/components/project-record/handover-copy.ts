import type {
  ClosureItemKind,
  HandoverBlockingReason,
  HandoverOutstandingKind,
  HandoverResult,
  ProjectExportStage,
} from '@tatva/contracts';

/**
 * Copy for the structured handover (Scenario 2 W4.02, PR-06) and the handover pack. Rules as
 * `copy.ts` (33-PROJECT-RECORD/02 section 3): handover records what was agreed and what was done;
 * nothing here is about money, and no amount is shown. Results are always written in words, never
 * shown by colour alone. Dates are written in words. Sentence case. `copy.test.ts` scans this file.
 */

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** A small count in words ("two"), larger ones as digits. */
export const countInWords = (n: number) => WORDS[n] ?? String(n);
const linesInWords = (n: number) => `${countInWords(n)} ${n === 1 ? 'line' : 'lines'}`;

export const HANDOVER = {
  title: 'Handover',
  open: 'Handover',
  openSub: 'Check what was agreed against what was done',
  loading: 'Loading handover',
  failedTitle: 'Handover could not load',
  failedBody: 'Check your connection and try again.',
  notFoundTitle: 'This handover is not available',
  notFoundBody: 'It may have been removed, or it belongs to someone else.',
  notYetTitle: 'Handover opens once the job is under way',
  notYetBody: 'It starts after an estimate is accepted and the work is done.',
  offline: 'You are offline. Connect to make changes.',
  frozen: 'You can no longer make changes here',
  frozenBody: 'The handover stays readable.',
  // Where the job is
  state: {
    notRequested: 'Handover not asked for yet',
    requested: (day: string) => `Handover asked for on ${day}`,
    closed: 'This job is closed. The handover stays readable.',
    returned: (day: string) =>
      `Handover was asked for on ${day}, then the job went back to in progress.`,
  },
  // PR-01
  rowSub: {
    active: 'Ask for handover once the work is done',
    activeHome: 'What was agreed, checked line by line at the end',
    handover: 'Check what was agreed against what was done',
    closed: 'The check and the pack for your records',
  },
  needsTitle: 'Handover to review',
  needsBody: (first: string) =>
    `${first} has finished and asked for handover. Check each line and add a snag if something is not right.`,
  needsAction: 'Review handover',
  // The professional asks for handover
  requestIntro: (first: string) =>
    `When the work is done and every snag is accepted, ask for handover. ${first} sees each line you check.`,
  request: 'Ask for handover',
  requestTitle: 'Ask for handover?',
  requestBody: (first: string) =>
    `${first} is told the work is done. You then check each line of the agreed estimate.`,
  noteField: 'Care and warranty notes (optional)',
  noteHint: 'For example, wipe the shutters with a dry cloth. Hinges carry a 5 year warranty.',
  noteHelp: 'These go on the handover pack. No phone numbers or links.',
  requesting: 'Asking',
  requestedToast: 'Handover asked for',
  notReadyTitle: 'Not ready for handover yet',
  notReadyBody: 'Sort these out first, then ask again.',
  blocking: {
    not_active: 'The job is not in progress, so handover cannot be asked for.',
    no_accepted_estimate: 'No estimate has been accepted yet.',
    change_waiting: 'A change to the estimate is waiting for an answer.',
    open_issue: 'A snag or issue is not accepted yet.',
  } as Record<HandoverBlockingReason, string>,
  blockingSnag: (title: string) => `Snag not accepted yet: ${title}`,
  blockingOpen: {
    no_accepted_estimate: 'Open the estimate',
    change_waiting: 'Open the change',
    open_issue: 'Open the snag',
  } as Partial<Record<HandoverBlockingReason, string>>,
  // Withdraw
  withdraw: 'Withdraw the handover request',
  withdrawTitle: 'Withdraw the handover request?',
  withdrawBody: (first: string) =>
    `The job goes back to in progress. Your line checks are kept. ${first} is told.`,
  withdrawing: 'Withdrawing',
  withdrawnToast: 'Handover request withdrawn',
  keep: 'Keep it',
  // Lines
  linesTitle: 'What was agreed',
  linesSub: (v: number) => `Each line of the accepted estimate, version ${v}.`,
  linesNone: 'The lines show here once handover is asked for.',
  checkedCount: (done: number, all: number) => `${done} of ${all} lines checked`,
  wholeJob: 'Whole job',
  result: {
    as_agreed: 'Done as agreed',
    changed: 'Done, changed',
    not_done: 'Not done',
  } as Record<HandoverResult, string>,
  unchecked: 'Not checked yet',
  resultLabel: (r: string) => `Result: ${r}`,
  changedIn: (v: number) => `Changed in version ${v}`,
  changedInHint: (v: number) => `See what changed in version ${v}`,
  check: 'Check this line',
  recheck: 'Change the check',
  checkTitle: 'Check this line',
  checkField: 'How was it done',
  checkNote: 'Note (optional)',
  checkNoteHint: 'For example, handles changed to brass at your request',
  checkNoteHelp: 'No phone numbers or links.',
  checkSave: 'Save check',
  checkSaving: 'Saving',
  checkSavedToast: 'Line checked',
  checkPick: 'Pick how the line was done.',
  proNote: (note: string) => `Note: ${note}`,
  // Outstanding
  outstandingTitle: 'Outstanding items',
  outstandingCount: (n: number) =>
    n === 0 ? 'Nothing outstanding' : `${n} ${n === 1 ? 'item' : 'items'} outstanding`,
  outstandingNone: 'Every line is checked and every snag is accepted.',
  outstanding: {
    line_unchecked: 'Line not checked yet',
    line_not_done: 'Line not done',
    issue_open: 'Snag not accepted yet',
    milestone_open: 'Milestone not confirmed yet',
  } as Record<HandoverOutstandingKind, string>,
  ready: 'Ready: nothing is outstanding.',
  notReady: 'Not ready: some items are still outstanding.',
  // The homeowner adds a snag
  snagTitle: 'Found something not right?',
  snagBody: (first: string) =>
    `Add a snag. The job goes back to in progress so ${first} can fix it.`,
  snagAdd: 'Add snag',
  snagAddedToast: 'Snag added. The job is back in progress.',
  // Care notes
  careTitle: 'Care and warranty notes',
  careNone: 'No care notes were written.',
  // Record sections
  approvalsTitle: 'Approvals',
  approvalsNone: 'No approvals recorded.',
  approvalEstimate: (v: number) => `Estimate version ${v}`,
  approvalMilestone: (title: string) => `Milestone: ${title}`,
  decision: {
    approved: 'approved',
    rejected: 'declined',
    withdrawn: 'withdrawn',
    superseded: 'replaced by a later version',
  } as Record<'approved' | 'rejected' | 'withdrawn' | 'superseded', string>,
  approvalBy: (what: string, decision: string, who: string, day: string) =>
    `${what} ${decision} by ${who} on ${day}`,
  documentsTitle: 'Documents shared',
  documentsNone: 'No documents were shared in this chat.',
  documentLine: (title: string, v: number, day: string) => `${title}, version ${v}, sent ${day}`,
  snagsTitle: 'Snags and issues',
  snagsNone: 'No snags or issues were added.',
  milestonesTitle: 'Milestones',
  milestonesNone: 'No milestones were agreed.',
  moved: (n: number) => (n === 0 ? 'Date never moved' : `Date moved ${times(n)}`),
  // The pack
  packTitle: 'Handover pack',
  packBody:
    'A PDF of this handover for your records: the line check, approvals, documents, snags, milestones and care notes.',
  packMake: 'Make the handover pack',
  packMaking: 'Starting',
  packPreparing: 'Preparing the pack',
  packProgress: (done: number, all: number) => `Step ${done} of ${all}`,
  stage: {
    queued: 'Waiting to start',
    reading_record: 'Reading the job record',
    drawing_pages: 'Drawing the pages',
    writing_file: 'Saving the file',
    ready: 'Ready',
    failed: 'Could not be made',
  } as Record<ProjectExportStage, string>,
  packReady: 'The pack is ready',
  packReadyMeta: (pages: number | null) =>
    pages === null ? 'PDF' : `PDF, ${pages} ${pages === 1 ? 'page' : 'pages'}`,
  packOpen: 'Open the pack',
  packOpening: 'Opening',
  packAgain: 'Make it again',
  packFailed: 'The pack could not be made.',
  packRetry: 'Try again',
  packLimited: 'You have made the most packs allowed today. Try again tomorrow.',
  packOpenFailed: 'The pack could not be opened. Try again.',
  // W4.03 the homeowner accepts handover, which closes the job
  acceptTitle: 'Accept handover',
  acceptIntro: (first: string) =>
    `When everything is checked, accept handover. The job closes and stays readable for you and ${first}.`,
  accept: 'Accept handover',
  acceptA11y: 'Accept handover and close the job',
  acceptReady:
    'Ready to accept: every line is checked, every snag accepted and every milestone confirmed.',
  acceptNotReady: 'Not ready to accept yet. These are still open:',
  acceptSheetTitle: 'Accept handover and close the job?',
  acceptSheetBody: (first: string) =>
    `The job closes. Nothing more can be changed, and ${first} can start a new job with you in this chat. The record and the handover pack stay available.`,
  acceptNotDone: (n: number) =>
    n === 0
      ? 'Every line is marked done.'
      : `${linesInWords(n).replace(/^./, (c) => c.toUpperCase())} ${n === 1 ? 'is' : 'are'} marked not done. By accepting, you agree to close with ${n === 1 ? 'it' : 'them'} as they are.`,
  acceptSubject: (title: string) => `Handover of ${title}`,
  acceptPack: 'The handover pack you saw',
  accepting: 'Closing',
  acceptedToast: 'Handover accepted. The job is closed.',
  closeBlockedTitle: 'Not ready to close yet',
  closeBlockedBody: 'Something changed meanwhile. Sort these out first, then accept again.',
  closing: {
    handover_requested: 'Handover not asked for yet',
    estimate_accepted: 'No estimate accepted yet',
    line_checked: 'Line not checked yet',
    issue_accepted: 'Snag not accepted yet',
    milestone_confirmed: 'Milestone not confirmed yet',
  } as Record<ClosureItemKind, string>,
  closingOpen: 'Open',
  staleAccept: 'The handover changed meanwhile. Check it again before you accept.',
  closedOn: (day: string) => `Closed on ${day}`,
  closedBody: 'Everything stays readable. Download the handover pack for your records.',
  // Errors
  stateChanged: 'The handover changed meanwhile. It now shows what is current.',
  blocked: 'Remove phone numbers and links. Share them in the chat instead.',
  failed: 'That did not go through. Try again.',
};
