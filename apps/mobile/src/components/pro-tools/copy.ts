import type { ProTool, QuotationGap } from '@tatva/contracts';

/**
 * Copy for the professional tools (TB-11; prompt 67). Lines from file 67 where it draws them; the
 * option 2 scope line (no messages read, D-TB-98), the budget hint (D-TB-114) and every line marked
 * PROPOSED there are PROPOSED here too. Counsel wording is a placeholder (TB11-Q3).
 */

export const TOOLS_MENU = {
  eyebrow: 'Draft with AI',
  rows: {
    client_brief: {
      title: 'Client brief',
      sub: 'Turn your notes and shared boards into a brief you can check and send.',
    },
    quotation: {
      title: 'Quotation',
      sub: 'Draft the items from a brief. You add every quantity and price.',
    },
    client_update: { title: 'Client update', sub: 'Turn site notes into a clear update.' },
  } satisfies Record<ProTool, { title: string; sub: string }>,
};

export const TOOL_TITLE: Record<ProTool, string> = {
  client_brief: 'Client brief',
  quotation: 'Quotation',
  client_update: 'Client update',
};

export const PRO = {
  forClient: (name: string) => `For ${name}`,
  scopeBrief:
    'Only your notes and the boards you tick are sent to the AI service. No messages are read.',
  scopeQuotation:
    'The AI drafts items, descriptions and units only. You enter every quantity and rate.',
  scopeUpdate: 'Short notes are fine. Only these notes are sent to the AI service.',
  piiLine: 'Phone numbers and email addresses are removed before sending.',
  notesLabel: 'Your notes',
  notesBriefHint: 'Add anything from calls or site visits.',
  notesQuoteHint: 'Paste or type what you know about the work.',
  siteNotesLabel: 'Your site notes',
  boardsLabel: 'Shared in this conversation',
  noBoards: 'No boards are shared in this conversation yet.',
  boardItems: (n: number) => (n === 1 ? '1 item' : `${n} items`),
  fromBrief: (title: string) => `Your brief: ${title}`,
  fromNotes: 'Start from notes',
  tone: 'Tone',
  tones: { clear: 'Clear and brief', warm: 'Warm', formal: 'Formal' },
  draftBrief: 'Draft the brief',
  draftItems: 'Draft the items',
  draftUpdate: 'Draft the update',
  nothingChosen: 'Add notes or tick a board.',
  notesShort: 'Add a few words about today’s visit.',
  writeMyself: 'Write it myself',
  emptyQuotation: 'Start with an empty document',
  offline: "You're offline. Connect to draft.",
  failed: "We couldn't make the draft. Your notes are kept.",
  policy: "This content can't be sent to the AI service. Write it yourself, or change your notes.",
  limit: 'No AI drafts left this week. You can still write it yourself.',
  tryAgain: 'Try again',
  drafts: 'Your drafts',
  continueDraft: 'Continue',
  figuresRemoved: 'We removed figures the AI added that were not in your notes. Check the draft.',
  figuresRemovedQuote:
    'We removed figures from the AI draft. Rates and quantities are always yours to enter.',
  saved: 'Saved',
  saving: 'Saving',
  saveFailed: "Couldn't save. Your changes are kept on this phone. Try again.",
  review: 'Review before sending',
  discard: 'Discard draft',
  discardConfirm: 'Discard this draft?',
  discardBody: 'The draft is deleted. Anything already sent stays in the conversation.',
  keep: 'Keep',
  unavailable: {
    not_professional: 'Only the professional in this conversation can use these tools.',
    not_verified: 'These tools are for verified professionals.',
    conversation_closed: "This conversation is closed, so this can't be sent.",
    blocked: "This conversation is closed, so this can't be sent.",
  },
};

export const BRIEF_FIELDS = [
  { key: 'client', title: 'Client', list: false },
  { key: 'home', title: 'Home', list: false },
  { key: 'rooms', title: 'Rooms', list: true },
  { key: 'style', title: 'Style', list: false },
  { key: 'needs', title: 'Needs', list: true },
  { key: 'must_keeps', title: 'Must-keeps', list: false },
  { key: 'budget_as_stated', title: 'Budget as stated by the client', list: false },
  { key: 'open_questions', title: 'Open questions', list: true },
] as const;

export const BRIEF_HINT = {
  list: 'One per line.',
  budget:
    "Only the client's own words, in quotation marks. Leave empty to send 'Not stated by the client.'",
};

export const QUOTE = {
  rule: 'Quantities and rates are empty until you enter them.',
  qty: 'Qty',
  rate: 'Rate ₹',
  amount: 'Amount',
  amountEmpty: 'Add quantity and rate',
  tbc: 'To be confirmed',
  addLine: 'Add line',
  removeLine: 'Delete line',
  lineName: 'Line description',
  subtotal: 'Subtotal',
  unpriced: (n: number) => `Lines without a price: ${n}`,
  gst: 'GST',
  exclusive: 'Prices exclude GST',
  inclusive: 'Prices include GST',
  gstRate: 'GST rate %',
  gstIncluded: (r: string) => `GST included: ${r}`,
  total: 'Total',
  totalEmpty: 'Total appears when you add rates',
  inclusions: 'Inclusions',
  exclusions: 'Exclusions',
  terms: 'Payment terms and notes',
  writtenByYou: 'Written by you',
  validUntil: 'Valid until',
  validHint: 'As YYYY-MM-DD, for example 2026-11-30.',
  gaps: {
    no_lines: 'Add at least one line.',
    unpriced_lines: 'Every line needs a quantity and rate, or "To be confirmed".',
    gst_mode: 'Choose whether prices include GST.',
    gst_rate: 'Enter the GST rate.',
    valid_until: 'Set the date this quotation is valid until.',
  } satisfies Record<QuotationGap, string>,
};

export const REVIEW = {
  title: 'Review before sending',
  seen: (name: string) => `${name} will see this with a "Made with AI" label and your name.`,
  seenManual: (name: string) => `${name} will see this with your name.`,
  tick: {
    client_brief: 'I have checked this brief',
    quotation: 'I have checked every line, quantity and price',
    client_update: 'I have checked this update',
  } satisfies Record<ProTool, string>,
  send: (name: string) => `Send to ${name}`,
  sending: 'Sending',
  sent: (name: string) => `Sent to ${name}.`,
  failed: 'Not sent. Your draft is kept. Try again.',
  incomplete: 'Finish these first:',
};

export const DOC_CARD = {
  open: 'Open',
  quotationTitle: (business: string) => `Draft quotation from ${business}`,
  byline: (author: string, business: string | null, day: string) =>
    `From ${business ? `${author}, ${business}` : author} · ${day}`,
  version: (n: number) => `Version ${n}`,
  totalLine: (total: string, mode: 'exclusive' | 'inclusive' | null) =>
    `Total ${total}${mode === 'exclusive' ? ' excl. GST' : mode === 'inclusive' ? ' incl. GST' : ''}`,
  validUntil: (day: string) => `Valid until ${day}`,
  notPriced: 'Not priced in this document',
  footer:
    'Prices are set by the professional. It is not an order and no payment is taken through it. [COUNSEL: final footer wording]',
  hidden: 'This content is under review.',
  budgetNotStated: 'Not stated by the client.',
};
