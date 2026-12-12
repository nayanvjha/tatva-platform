/**
 * Copy for the project record, Part 1 (Track A PR-1, PR1.3), from the sheet
 * DESIGN/02-DESIGN-SHEETS/src/tatva-project-record.html. Rules (33-PROJECT-RECORD/02 section 3, D-PR1-23):
 * Tatva records what two people agreed and never holds, collects or releases money; amounts read
 * "Estimate total", "Agreed amount", "New total" or "Difference"; changes are stated as facts; sentence
 * case; no em dashes. `copy.test.ts` scans this file for the words that must never appear. English only;
 * Hindi waits on the Hindi decision.
 */

/** The fixed line on every accept sheet, verbatim (D-PR1-23). */
export const FIXED_LINE = (professional: string) =>
  `Tatva records what you and ${professional} agreed. Tatva does not collect, hold or release money.`;

export const PILL = {
  toReview: 'Estimate to review',
  active: 'Active',
  change: 'Change to review',
  cancelled: 'Cancelled',
  closed: 'Closed',
  handover: 'Handover',
  waiting: (first: string) => `Waiting for ${first}`,
  draft: 'Draft',
  changesAsked: 'Changes asked',
  proposed: 'Proposed',
  accepted: 'Accepted',
};

export const HEAD = {
  withPro: (name: string) => `With ${name}`,
  forClient: (name: string) => `For ${name}`,
  proposed: (day: string) => `Proposed ${day}`,
  agreed: (day: string) => `Agreed ${day}`,
  cancelledByYou: (day: string) => `Cancelled by you on ${day}`,
  cancelledOn: (day: string) => `Cancelled ${day}`,
  /** W4.03: a closed job. */
  closedOn: (day: string) => `Closed ${day}`,
  version: (v: number, sentDay: string | null) =>
    sentDay ? `Version ${v}, sent ${sentDay}` : `Version ${v}, not sent`,
  versionAccepted: (v: number, day: string) => `Version ${v}. Accepted by you on ${day}`,
  versionAcceptedPro: (v: number, day: string) => `Version ${v}. Accepted on ${day}`,
  draftChange: (v: number, agreed: number) => `Version ${v}, not sent. Agreed: version ${agreed}`,
};

export const HOME_SCREEN = {
  title: 'Project',
  more: 'More options',
  tabs: { estimate: 'Estimate', files: 'Files' },
  needsEstimateTitle: 'Estimate to review',
  needsEstimateBody: (v: number, first: string, day: string) =>
    `Version ${v} from ${first}, sent ${day}.`,
  reviewEstimate: 'Review estimate',
  needsChangeTitle: (first: string) => `${first} changed the estimate`,
  needsChangeBody: (total: string) => `New total ${total}. Nothing changes until you accept.`,
  seeChanges: 'See the changes',
  needsSendTitle: 'Write the estimate',
  needsSendBody: (first: string) => `${first} sees nothing until you send it.`,
  needsSendDeclinedTitle: (first: string) => `${first} asked for changes`,
  needsSendDeclinedBody: 'Edit the estimate and send a new version.',
  editEstimate: 'Edit estimate',
  writeEstimate: 'Write estimate',
  remind: (first: string) => `Remind ${first}`,
  reminded: (first: string) => `${first} was reminded.`,
  remindLimit: 'You can remind once a day.',
  estimateVersion: (v: number) => `Estimate, version ${v}`,
  sentLines: (day: string, lines: number, rooms: number) =>
    `Sent ${day}. ${lines} ${lines === 1 ? 'line' : 'lines'}${
      rooms > 0 ? ` in ${rooms} ${rooms === 1 ? 'room' : 'rooms'}` : ''
    }`,
  sent: (day: string) => `Sent ${day}`,
  sentWaiting: (day: string) => `Sent ${day}. Waiting for you`,
  sentWaitingPro: (day: string, first: string) => `Sent ${day}. Waiting for ${first}`,
  agreedAccepted: (day: string) => `Agreed amount. Accepted by you on ${day}`,
  agreedAcceptedPro: (day: string) => `Agreed amount. Accepted on ${day}`,
  agreedShort: (day: string) => `Agreed amount. Accepted ${day}`,
  agreedWhenCancelled: 'Agreed amount when cancelled',
  declinedOn: (day: string) => `Changes asked on ${day}`,
  withdrawn: 'Replaced by a newer version',
  draftNotSent: 'Draft, not sent',
  earlier: 'Earlier versions',
  noEstimate: 'No estimate yet',
  noEstimateBody: (first: string) => `${first} has not sent an estimate yet.`,
  designLinked: (title: string, v: number) => `Design: ${title}, version ${v}`,
  designLinkedSub: (first: string) => `Linked by you. ${first} can see this version`,
  designLinkedPro: (v: number) => `Design linked by your client, version ${v}`,
  designChange: 'Change',
  designLink: 'Link one of your designs',
  designLinkSub: (first: string) =>
    `${first} can then fill the estimate with its sizes and materials`,
  designPick: 'Link a design',
  designPickBody: (first: string) =>
    `${first} can see the version you link, and only that one. Linking again picks the newest version.`,
  designNone: 'You have no saved designs with a room yet.',
  designUnlink: 'Remove the link',
  designVersion: (v: number) => `Version ${v}`,
  designFailed: 'The design could not be linked. Try again.',
  board: (name: string) => `Board: ${name}`,
  boardUnnamed: 'Board shared in your conversation',
  boardSub: 'Shared in your conversation',
  filesEmptyTitle: 'No files yet',
  filesEmptyBody: 'Photos from site arrive here with milestones.',
  cancelTitle: 'Cancel this project?',
  cancelBodyHome: (first: string) =>
    `${first} will be told. The project and its estimates stay in your records.`,
  cancelReason: 'Reason',
  cancelReasonHint: 'For example, we have decided to wait until March',
  cancelReasonHelp: 'Needed for an active project. No phone numbers or links.',
  cancelReasonOptional: 'Optional for a proposed project. No phone numbers or links.',
  cancelConfirm: 'Cancel project',
  cancelKeep: 'Keep project',
  cancelMenu: 'Cancel project',
  // W4.03: a closed job is final and read only; the handover pack stays available.
  closedTitle: (day: string) => `This job closed on ${day}`,
  closedBody: 'Handover was accepted. Everything stays readable and nothing more can be changed.',
  closedPack: 'Download record',
  cancelledTitle: 'This project was cancelled',
  cancelledReason: (reason: string) => `Reason: ${reason}`,
  cancelledAccountClosed: 'Account closed',
  cancelledNoReason: 'No reason was given.',
  frozen: 'You can no longer make changes here',
  frozenBody: 'This project stays readable.',
  notFoundTitle: 'This project is not available',
  notFoundBody: 'It may have been removed, or it belongs to someone else.',
  goToMessages: 'Go to Messages',
  failedTitle: 'The project could not load',
  failedBody: 'Check your connection and try again.',
  offlineAccept: 'You are offline. Accepting needs a connection.',
};

export const ESTIMATE = {
  title: 'Estimate',
  subtotal: 'Subtotal',
  gstAdded: (rate: string, by: string) => `GST at ${rate}%, added by ${by}`,
  gstIncluded: (rate: string, by: string) => `GST at ${rate}%, included by ${by}`,
  gstNone: 'GST',
  byYou: 'you',
  gstNotAdded: 'Not added',
  total: 'Estimate total',
  agreedTotal: 'Agreed amount',
  noRate: 'No rate',
  at: (rate: string) => ` at ${rate}`,
  lines: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`,
  wholeJob: 'Whole job',
  termsBy: (name: string) => `Payment terms, written by ${name}`,
  termsNone: 'No payment terms were written.',
  accept: 'Accept estimate',
  askChanges: 'Ask for changes',
  askPrefill: 'About the estimate: ',
  acceptTitle: 'Accept this estimate?',
  /** W0.04: the approval facts in the accept sheet. */
  approvalSubject: (title: string) => `Estimate for ${title}`,
  approvalDesignPin: (v: number) => `Linked design, version ${v}`,
  acceptBody: (v: number, name: string) => `You are agreeing to version ${v} with ${name}.`,
  notYet: 'Not yet',
  accepting: 'Accepting',
  acceptedTitle: 'Estimate accepted',
  acceptedBody: (first: string) =>
    `This is now the agreed amount. A card was posted in your chat with ${first}.`,
  acceptedToast: 'Estimate accepted',
  /** The certificate-style stamp block shown once the estimate is accepted (sheet "stamp"). */
  stampApproved: 'Approved',
  stampByYou: 'Approved by you',
  stampByHomeowner: (name: string) => `Approved by ${name}, homeowner`,
  staleTitle: 'A newer estimate arrived',
  // Scenario 2 W3.07: the plan changed after this estimate was filled from it.
  planChangedTitle: 'Plan changed since this estimate',
  planChangedBody: (first: string) =>
    `Some measured quantities or codes changed. ${first} needs to recalculate and send it again before it can be accepted.`,
  planChangedPro:
    'Some measured quantities or codes changed. Recalculate from the plan in the draft, check it and send it again.',
  planLineChange: (label: string, from: number | null, to: number | null, unit: string) =>
    `${label}: ${from ?? 'none'} ${unit} before, ${to ?? 'none'} ${unit} now`,
  planCodeChange: (label: string, from: string | null, to: string | null) =>
    `${label}: code ${from ?? 'none'} before, ${to ?? 'none'} now`,
  staleBody: (first: string, v: number) =>
    `${first} sent version ${v} while you were reading. Nothing was accepted.`,
  staleBodyUnknown: (first: string) =>
    `${first} sent a newer version while you were reading. Nothing was accepted.`,
  seeChanges: 'See the changes',
  seeNewest: 'See the newest estimate',
  declineMenu: 'Decline this version',
  declineTitle: (v: number) => `Decline version ${v}?`,
  declineBody: (first: string) =>
    `${first} will be told you asked for changes. A new version can follow.`,
  declineConfirm: 'Decline',
  declineKeep: 'Keep reading',
  declining: 'Declining',
  declinedTitle: 'You asked for changes',
  declinedBody: (first: string) => `${first} can send a new version. This one stays in the record.`,
  withdrawnTitle: 'A newer version replaced this one',
  failed: 'That did not go through. Try again.',
  notVerified: (first: string) =>
    `${first} isn't taking new projects right now, so this estimate cannot be accepted. You can still decline it or keep talking in the chat.`,
  offline: 'You are offline. Connect to accept or decline.',
  notFoundTitle: 'This estimate is not available',
};

export const CHANGES = {
  title: 'Changes to the estimate',
  reasonFrom: (first: string) => `Reason from ${first}`,
  agreedVersion: (v: number) => `Agreed amount, version ${v}`,
  earlierVersion: (v: number) => `Estimate total, version ${v}`,
  newVersion: (v: number) => `New total, version ${v}`,
  difference: 'Difference',
  totalLabel: 'Total',
  noChange: (total: string) => `No change, ${total}`,
  added: (n: number) => `Added, ${n} ${n === 1 ? 'line' : 'lines'}`,
  changed: (n: number) => `Changed, ${n} ${n === 1 ? 'line' : 'lines'}`,
  removed: (n: number) => `Removed, ${n} ${n === 1 ? 'line' : 'lines'}`,
  unchanged: 'Unchanged',
  unchangedLines: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'} as before`,
  was: {
    quantity: (old: string) => `Quantity was ${old}`,
    unit: (old: string) => `Unit was ${old}`,
    rate: (old: string) => `Rate was ${old}`,
    label: (old: string) => `Name was ${old}`,
    room: (old: string) => `Room was ${old}`,
    kind: 'Kind changed',
    spec: (old: string | null) => (old ? `Size or finish was ${old}` : 'Size or finish added'),
  },
  termsChanged: 'Payment terms changed',
  gstChanged: 'GST changed',
  accept: 'Accept changes',
  acceptTitle: (v: number) => `Accept version ${v}?`,
  acceptBody: (name: string, total: string, old: number) =>
    `The new agreed amount with ${name} becomes ${total}. Version ${old} is kept in the record.`,
  acceptBodyFirst: (name: string, total: string) =>
    `The agreed amount with ${name} becomes ${total}.`,
  acceptedToast: 'Changes accepted',
  nothingWaiting: 'Nothing is waiting for you on this version.',
};

export const START = {
  title: 'Start a project',
  menuTitle: 'Start a project',
  menuSub: (first: string) => `An estimate ${first} can accept, kept with this chat`,
  menuOpen: (first: string, title: string) =>
    `${first} already has an open project with you: ${title}`,
  intro: (name: string) => `For ${name}. Nothing is shown until you send the first estimate.`,
  name: 'Project name',
  board: 'Link a board',
  boardHelp: (first: string) => `Boards ${first} shared in this chat.`,
  boardNone: 'No board',
  designTitle: 'Design',
  designSub: (first: string) =>
    `Only ${first} can link a design. Ask in the chat if you need sizes.`,
  create: 'Create and write estimate',
  creating: 'Creating',
  blocked: 'Remove phone numbers and links. Share them in the chat instead.',
  nameNeeded: 'Give the project a name.',
  open: (title?: string) =>
    title
      ? `There is already an open project here: ${title}`
      : 'There is already an open project here.',
  notActive: 'A project can start once the conversation is active.',
  frozen: 'This conversation is closed, so a project cannot start here.',
  failed: 'The project could not be created. Try again.',
  notVerified:
    'Your verification is paused, so a new project cannot start. This conversation continues.',
  offline: 'You are offline. Connect to create the project.',
};

export const EDITOR = {
  title: 'Estimate',
  more: 'More options',
  openProject: 'Open project',
  emptyTitle: 'Add the first line',
  emptyBody: (first: string) =>
    `Add lines by hand, or fill them from the design ${first} linked or from a quotation you sent.`,
  addLine: 'Add line',
  editLine: 'Edit line',
  removeLine: 'Remove line',
  fillDesign: 'Fill from design',
  fillQuotation: 'Fill from quotation',
  noDesign: (first: string) => `${first} has not linked a design yet.`,
  gst: 'GST',
  gstHelp: (first: string) => `Shown to ${first} as you set it.`,
  gstOptions: {
    none: 'No GST',
    exclusive: (rate: string) => `Add ${rate}% on top`,
    inclusive: (rate: string) => `${rate}% included in rates`,
  },
  terms: 'Payment terms',
  termsHelp: (first: string) =>
    `Shown before ${first} accepts. No phone numbers, links or bank details.`,
  termsBlocked: (first: string) =>
    `Remove links, phone numbers and payment IDs. Agree how to pay directly with ${first}.`,
  saved: (time: string) => `Saved ${time}`,
  saving: 'Saving',
  saveFailed: 'Not saved. Your changes are kept on this screen. Try again.',
  retrySave: 'Try again',
  send: 'Send estimate',
  sendChanges: 'Send changes',
  sendNeedsLine: 'Add at least one priced line to send',
  unpricedCount: (n: number) => `${n} ${n === 1 ? 'line has' : 'lines have'} no rate`,
  addRate: 'Add a rate to send',
  unpricedNamed: (names: string) => `Add a rate to send: ${names}`,
  blockedLine: 'Remove phone numbers and links from this line.',
  blockedSave: 'Remove phone numbers and links, then it saves.',
  fixTerms: 'Fix the payment terms to send',
  sendTitle: (first: string) => `Send estimate to ${first}?`,
  sendBody: (first: string, v: number, total: string) =>
    `${first} will see version ${v} with a total of ${total}. Once sent, this version cannot be edited. Changes later make version ${v + 1}.`,
  changeTitle: (first: string) => `Send changes to ${first}?`,
  changeBody: (total: string, agreed: string, agreedV: number, first: string) =>
    `New total ${total}, agreed ${agreed}. Version ${agreedV} stays the agreed amount until ${first} accepts.`,
  changeBodyNoAgreed: (first: string, v: number, total: string) =>
    `${first} will see version ${v} with a total of ${total}.`,
  reason: 'Reason for the change',
  reasonHelp: (first: string) => `${first} sees this with the changes.`,
  reasonShort: 'Write at least 5 characters.',
  keepEditing: 'Keep editing',
  agreedUnknown: 'the agreed amount',
  sending: 'Sending',
  sentToast: (first: string) => `Sent to ${first}.`,
  sendFailed: 'Not sent. Your draft is kept. Try again.',
  notVerified: 'Not sent. Your verification is paused. Your draft is kept.',
  rateLimited: 'Too many sends in the last hour. Try again later.',
  readOnlyTitle: 'This estimate cannot be edited now',
  readOnlyBody: 'The project is cancelled or closed.',
  // Add line sheet
  lineLabel: 'What it is',
  lineRoom: 'Room',
  lineRoomNone: 'Whole job',
  lineRoomNew: 'New room',
  lineRoomName: 'Room name',
  lineKind: 'Kind',
  kinds: {
    item: 'Item',
    labour: 'Labour',
    material: 'Material',
    service: 'Service',
    other: 'Other',
  },
  lineQty: 'Quantity',
  lineQtyHelp: 'Up to two decimals.',
  lineQtyError: 'Enter a quantity above 0, up to two decimals.',
  lineUnit: 'Unit',
  lineRate: 'Rate',
  lineRateHelp: (amount: string) => `Amount ${amount}`,
  lineRateError: 'Enter the rate in rupees, for example 2,400.',
  lineSize: 'Size, mm (optional)',
  lineSizeHint: '600 x 560 x 2100',
  lineSizeError: 'Write up to three sizes in mm, for example 600 x 560 x 2100.',
  lineFinish: 'Material and finish (optional)',
  lineNote: 'Note (optional)',
  lineLabelNeeded: 'Say what the line is.',
  lineSave: 'Save line',
  // Fill sheets
  fillDesignBody: (first: string, title: string, n: number) =>
    `${first} linked ${title}. ${n === 1 ? 'Its 1 object' : `Its ${n} objects`} will be added as lines with sizes and materials. You add the rates.`,
  fillDesignBodyGeneric: (first: string, v: number) =>
    `${first} linked a design, version ${v}. Each object in it will be added as a line with its sizes and materials. You add the rates.`,
  fillDesignGo: 'Add the lines',
  fillQuotationBody:
    'Choose a quotation you sent in this chat. Its lines, rates, terms and GST are copied. Later edits to either one do not change the other.',
  quotationSummary: (day: string, lines: number, tbc: number) =>
    `Sent ${day}. ${lines} ${lines === 1 ? 'line' : 'lines'}${tbc > 0 ? `, ${tbc} to be confirmed` : ''}`,
  quotationVersion: (title: string, v: number) => (v > 1 ? `${title}, version ${v}` : title),
  fillQuotationGo: (n: number) => `Copy ${n} ${n === 1 ? 'line' : 'lines'}`,
  fillAdded: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'} added. Add the rates.`,
  fillFailed: 'The lines could not be added. Try again.',
  fillDesignGone: 'The linked design is no longer available.',
  // Scenario 2 W3.06: fill from the linked plan's measured quantities.
  fillPlan: 'Fill from plan',
  fillPlanBody:
    'Each measured item of the home plan (floors, walls, ceilings, doors, windows, furniture, cabinets) is added with its quantity and unit, marked "From plan". Lines already filled from this plan version are not added again. You add the rates.',
  fillPlanGo: 'Add the plan lines',
  fillPlanNone:
    'No plan is linked to this job yet. Ask the homeowner to add their plan to the home project.',
  fromPlan: (v: number) => `From plan v${v}`,
  recalculatePlan: 'Recalculate from plan',
  recalculated: 'Quantities updated from the plan. Check the rates and send.',
};

export const LIST = {
  title: 'Projects',
  homeTitle: 'Your projects',
  seeAll: 'See all projects',
  showMore: 'Show more',
  groups: {
    needs: 'Needs you',
    waiting: 'Waiting for client',
    active: 'Active',
    closed: 'Closed',
    cancelled: 'Cancelled',
  },
  sub: {
    total: (name: string, total: string) => `${name}. Estimate total ${total}`,
    noEstimate: (name: string) => `${name}. Estimate not sent yet`,
    sendEstimate: (name: string) => `${name}. Send the estimate`,
    versionSent: (name: string, v: number) => `${name}. Version ${v} sent`,
    cancelled: (name: string, day: string) => `${name}. Cancelled ${day}`,
    closed: (name: string, day: string) => `${name}. Closed ${day}`,
  },
  emptyTitle: 'No projects yet',
  emptyBody: 'Start one from a conversation: open Tools and choose Start a project.',
  emptyHomeBody: 'Projects appear here when a professional sends you an estimate.',
  loading: 'Loading projects',
  failedTitle: 'Projects could not load',
  failedBody: 'Check your connection and try again.',
  offTitle: 'Projects are not available yet',
  offBody: 'This part of Tatva is not switched on for your account.',
};

export const CARD = {
  label: 'Project',
  open: 'Open project',
  review: 'Review estimate',
  seeChanges: 'See the changes',
  edit: 'Edit estimate',
  proposedMine: 'You proposed a project',
  proposed: (first: string) => `${first} proposed a project`,
  sentMine: 'You sent a new estimate',
  sent: (first: string) => `${first} sent a new estimate`,
  acceptedMine: 'You accepted the estimate',
  accepted: (first: string) => `${first} accepted the estimate`,
  changeMine: 'You changed the estimate',
  change: (first: string) => `${first} changed the estimate`,
  changeAcceptedMine: 'You accepted the changes',
  changeAccepted: (first: string) => `${first} accepted the changes`,
  declinedMine: 'You asked for changes',
  declined: (first: string) => `${first} asked for changes`,
  cancelled: 'Project cancelled',
  cancelledClosed: 'Project cancelled: account closed',
  updated: 'Project updated',
  // Scenario 2 W4.04 milestone cards.
  milestoneSubmitted: (who: string) => `${who} submitted a milestone for confirmation`,
  milestoneSubmittedMine: 'You submitted a milestone for confirmation',
  milestoneConfirmed: (who: string) => `${who} confirmed a milestone`,
  milestoneConfirmedMine: 'You confirmed a milestone',
  milestoneMoved: (who: string) => `${who} moved a milestone date`,
  milestoneMovedMine: 'You moved a milestone date',
  milestoneConfirmAction: 'See and confirm',
  milestoneOpen: 'Open milestone',
  // Scenario 2 W4.01 snag cards.
  issueRaised: (who: string, title: string | null) =>
    title ? `${who} added a snag: ${title}` : `${who} added a snag`,
  issueRaisedMine: (title: string | null) =>
    title ? `You added a snag: ${title}` : 'You added a snag',
  issueAccepted: (who: string, title: string | null) =>
    title ? `${who} accepted the fix: ${title}` : `${who} accepted a fix`,
  issueAcceptedMine: (title: string | null) =>
    title ? `You accepted the fix: ${title}` : 'You accepted a fix',
  issueOpen: 'Open snag',
  // Scenario 2 W4.02 handover cards.
  handoverRequested: (who: string) => `${who} asked for handover`,
  handoverRequestedMine: 'You asked for handover',
  handoverWithdrawn: (who: string) => `${who} withdrew the handover request`,
  handoverWithdrawnMine: 'You withdrew the handover request',
  handoverReturned: (who: string) => `${who} added a snag, so the job is back in progress`,
  handoverReturnedMine: 'You added a snag, so the job is back in progress',
  // W4.03: the homeowner accepted handover and the job closed.
  projectClosed: (who: string) => `${who} accepted handover`,
  projectClosedMine: 'You accepted handover',
  projectClosedLine: (title: string) => `${title} is closed.`,
  handoverLineChecked: (who: string) => `${who} checked a line for handover`,
  handoverLineCheckedMine: 'You checked a line for handover',
  handoverReview: 'Review handover',
  handoverOpen: 'Open handover',
  version: (v: number) => `Version ${v}`,
  versionReason: (v: number, reason: string) => `Version ${v}. ${reason}`,
  versionDeclined: (v: number) => `Version ${v} declined`,
  cancelledLine: (title: string, reason: string | null) =>
    reason ? `${title}. Reason: ${reason}` : title,
  totalLabel: 'Estimate total',
  agreedLabel: 'Agreed amount',
  newTotalLabel: 'New total',
};
