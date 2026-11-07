import { AiCapabilityStatus } from './ai';
import { z } from './zod';

/**
 * Professional AI (Track B Part 11, TB-11; roadmap A10; prompt file 67). Three drafting tools a verified
 * professional uses inside one conversation: a client brief (AI-07), a quotation draft (AI-08) and a client
 * update (AI-09). The AI reads only the professional's notes and the boards shared in this conversation that
 * they tick, never a chat message (AI-07 option 2, D-TB-98). Each draft becomes a document the professional
 * edits and sends as a `document` card after a review tick. The AI never fills a quantity, rate, amount, GST
 * rate or validity (D-TB-102, D-TB-105). Every shape here is new (D-FO-06).
 */

const isoInstant = z.iso.datetime({ offset: false });
const isoDate = z.iso.date();
const id = z.uuid();

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

export const ProTool = z.enum(['client_brief', 'quotation', 'client_update']);
export type ProTool = z.infer<typeof ProTool>;

/** The AI capability behind each tool (enum values from migration 0020, F-1). */
export const PRO_TOOL_CAPABILITY = {
  client_brief: 'pro_brief',
  quotation: 'boq_draft',
  client_update: 'client_update',
} as const satisfies Record<ProTool, string>;
export type ProCapability = (typeof PRO_TOOL_CAPABILITY)[ProTool];

/** Notes the professional types: 0 to 2,000 characters (67.1, PROPOSED there). */
export const PRO_NOTES_MAX = 2_000;
/** Boards shared in the conversation that one brief may read (D-TB-98). */
export const PRO_BOARDS_MAX = 5;
/** The brief's budget section when the notes quote no budget (67.1 section 7). */
export const BUDGET_NOT_STATED = 'Not stated by the client.';

export const UpdateTone = z.enum(['clear', 'warm', 'formal']);
export type UpdateTone = z.infer<typeof UpdateTone>;

/** Units the AI may propose for a line (67.2). A unit is a word, never a quantity. */
export const QuotationUnit = z.enum([
  'nos',
  'set',
  'lot',
  'sq_ft',
  'running_ft',
  'sq_m',
  'running_m',
  'point',
]);
export type QuotationUnit = z.infer<typeof QuotationUnit>;

export const QUOTATION_UNIT_LABEL: Record<QuotationUnit, string> = {
  nos: 'nos',
  set: 'set',
  lot: 'lot',
  sq_ft: 'sq ft',
  running_ft: 'running ft',
  sq_m: 'sq m',
  running_m: 'running m',
  point: 'point',
};

// ---------------------------------------------------------------------------------------------
// Model outputs (`ai_runs.output`). J-30's copy step sets `flags.figures_removed` (D-TB-102).
// ---------------------------------------------------------------------------------------------

const DraftFlags = z
  .object({ injection_suspected: z.boolean(), figures_removed: z.boolean() })
  .strict();

const ClientBriefSectionsShape = {
  client: z.string().max(400),
  home: z.string().max(400),
  rooms: z.array(z.string().min(1).max(80)).max(12),
  style: z.string().max(600),
  needs: z.array(z.string().min(1).max(200)).max(12),
  must_keeps: z.string().max(400),
  budget_as_stated: z.string().max(300),
  open_questions: z.array(z.string().min(1).max(200)).max(8),
};
export const ClientBriefSections = z.object(ClientBriefSectionsShape).strict();
export type ClientBriefSections = z.infer<typeof ClientBriefSections>;

/** AI-07 output: the eight sections of 67.1. */
export const ProBriefDraft = z
  .object({ sections: ClientBriefSections, flags: DraftFlags })
  .strict();
export type ProBriefDraft = z.infer<typeof ProBriefDraft>;

const DraftLine = z
  .object({ description: z.string().min(1).max(200), unit: QuotationUnit })
  .strict();

/** AI-08 output: groups and lines with a description and a unit only. No figure field exists. */
export const QuotationDraft = z
  .object({
    title: z.string().min(1).max(120),
    groups: z
      .array(
        z
          .object({ name: z.string().min(1).max(80), lines: z.array(DraftLine).min(1).max(40) })
          .strict(),
      )
      .min(1)
      .max(12),
    flags: DraftFlags,
  })
  .strict();
export type QuotationDraft = z.infer<typeof QuotationDraft>;

/** AI-09 output: one update from the notes. */
export const ClientUpdateDraft = z
  .object({ text: z.string().min(1).max(4_000), flags: DraftFlags })
  .strict();
export type ClientUpdateDraft = z.infer<typeof ClientUpdateDraft>;

/** JSON schemas for `pro_brief/p1`, `boq_draft/p1`, `client_update/p1` (seed 029; a test keeps them equal). */
export const PRO_BRIEF_JSON_SCHEMA = z.toJSONSchema(ProBriefDraft);
export const QUOTATION_JSON_SCHEMA = z.toJSONSchema(QuotationDraft);
export const CLIENT_UPDATE_JSON_SCHEMA = z.toJSONSchema(ClientUpdateDraft);

// ---------------------------------------------------------------------------------------------
// Document bodies: what the professional edits and sends.
// ---------------------------------------------------------------------------------------------

export const ClientBriefBody = z.object({ sections: ClientBriefSections }).strict();
export type ClientBriefBody = z.infer<typeof ClientBriefBody>;

/** Largest rate on one line: ₹1,00,00,00,000 (in paise). */
const MAX_RATE_PAISE = 10_000_000_000;

export const QuotationLine = z
  .object({
    description: z.string().trim().min(1).max(200),
    unit: QuotationUnit,
    /** The professional's quantity, up to two decimals; null until entered. */
    qty: z
      .number()
      .min(0)
      .max(1_000_000)
      .refine((n) => Math.round(n * 100) === n * 100, 'two_decimals')
      .nullable(),
    /** The professional's rate in paise; null until entered. */
    rate_paise: z.number().int().min(0).max(MAX_RATE_PAISE).nullable(),
    /** Excluded from totals and listed as "Not priced in this document". */
    to_be_confirmed: z.boolean(),
  })
  .strict();
export type QuotationLine = z.infer<typeof QuotationLine>;

export const GstMode = z.enum(['exclusive', 'inclusive']);
export type GstMode = z.infer<typeof GstMode>;

export const QuotationBody = z
  .object({
    groups: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(80),
            lines: z.array(QuotationLine).max(60),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    /** No default (67.2): null until the professional picks one. */
    gst_mode: GstMode.nullable(),
    gst_rate_percent: z.number().min(0).max(28).nullable(),
    inclusions: z.string().max(2_000),
    exclusions: z.string().max(2_000),
    terms: z.string().max(2_000),
    valid_until: isoDate.nullable(),
  })
  .strict();
export type QuotationBody = z.infer<typeof QuotationBody>;

export const ClientUpdateBody = z.object({ text: z.string().max(4_000) }).strict();
export type ClientUpdateBody = z.infer<typeof ClientUpdateBody>;

export const PRO_TOOL_BODY = {
  client_brief: ClientBriefBody,
  quotation: QuotationBody,
  client_update: ClientUpdateBody,
} as const;

/** Totals from the professional's figures only (67.2): never from an AI value. */
export const QuotationTotals = z
  .object({
    subtotal_paise: z.number().int().min(0),
    gst_paise: z.number().int().min(0).nullable(),
    total_paise: z.number().int().min(0),
    priced_lines: z.number().int().min(0),
    unpriced_lines: z.number().int().min(0),
    to_be_confirmed_lines: z.number().int().min(0),
  })
  .strict();
export type QuotationTotals = z.infer<typeof QuotationTotals>;

/** A line's amount in paise, or null until both the quantity and the rate are entered. */
export function lineAmountPaise(line: QuotationLine): number | null {
  if (line.to_be_confirmed || line.qty === null || line.rate_paise === null) return null;
  return Math.round(line.qty * line.rate_paise);
}

/**
 * Subtotal of priced lines; GST added when prices exclude it, or the part inside the total when they
 * include it; null GST until a mode and a rate are both set.
 */
export function quotationTotals(body: QuotationBody): QuotationTotals {
  let subtotal = 0;
  let priced = 0;
  let unpriced = 0;
  let tbc = 0;
  for (const g of body.groups) {
    for (const line of g.lines) {
      if (line.to_be_confirmed) {
        tbc += 1;
        continue;
      }
      const amount = lineAmountPaise(line);
      if (amount === null) unpriced += 1;
      else {
        priced += 1;
        subtotal += amount;
      }
    }
  }
  const rate = body.gst_rate_percent;
  let gst: number | null = null;
  let total = subtotal;
  if (body.gst_mode === 'exclusive' && rate !== null) {
    gst = Math.round((subtotal * rate) / 100);
    total = subtotal + gst;
  } else if (body.gst_mode === 'inclusive' && rate !== null) {
    gst = Math.round((subtotal * rate) / (100 + rate));
  }
  return {
    subtotal_paise: subtotal,
    gst_paise: gst,
    total_paise: total,
    priced_lines: priced,
    unpriced_lines: unpriced,
    to_be_confirmed_lines: tbc,
  };
}

/** What stops a quotation being sent (D-TB-105); empty when it can go. */
export const QuotationGap = z.enum([
  'no_lines',
  'unpriced_lines',
  'gst_mode',
  'gst_rate',
  'valid_until',
]);
export type QuotationGap = z.infer<typeof QuotationGap>;

export function quotationGaps(body: QuotationBody): QuotationGap[] {
  const gaps: QuotationGap[] = [];
  const t = quotationTotals(body);
  if (t.priced_lines + t.unpriced_lines + t.to_be_confirmed_lines === 0) gaps.push('no_lines');
  if (t.unpriced_lines > 0) gaps.push('unpriced_lines');
  if (body.gst_mode === null) gaps.push('gst_mode');
  else if (body.gst_rate_percent === null) gaps.push('gst_rate');
  if (body.valid_until === null) gaps.push('valid_until');
  return gaps;
}

// ---------------------------------------------------------------------------------------------
// Documents and routes (D-TB-103)
// ---------------------------------------------------------------------------------------------

const DocumentBase = {
  id,
  conversation_id: id,
  version: z.number().int().min(1),
  title: z.string().min(1).max(120),
  made_with_ai: z.boolean(),
  /** The AI draft had figures that were not in the professional's notes, and they were removed. */
  figures_removed: z.boolean(),
  ai_run_id: id.nullable(),
  replaces_document_id: id.nullable(),
  sent_at: isoInstant.nullable(),
  sent_message_id: id.nullable(),
  created_at: isoInstant,
  updated_at: isoInstant,
};

export const ProDocument = z.discriminatedUnion('tool', [
  z.object({ ...DocumentBase, tool: z.literal('client_brief'), body: ClientBriefBody }).strict(),
  z
    .object({
      ...DocumentBase,
      tool: z.literal('quotation'),
      body: QuotationBody,
      totals: QuotationTotals,
      gaps: z.array(QuotationGap),
    })
    .strict(),
  z.object({ ...DocumentBase, tool: z.literal('client_update'), body: ClientUpdateBody }).strict(),
]);
export type ProDocument = z.infer<typeof ProDocument>;

export const ProDocumentList = z.object({ data: z.array(ProDocument).max(100) }).strict();
export type ProDocumentList = z.infer<typeof ProDocumentList>;

/** `POST /conversations/:id/pro-tools/:tool/drafts`. Which fields a tool needs is checked by the API. */
export const StartProDraft = z
  .object({
    notes: z.string().max(PRO_NOTES_MAX).optional(),
    /** Client brief: boards shared in this conversation (D-TB-98). */
    board_ids: z.array(id).max(PRO_BOARDS_MAX).optional(),
    /** Quotation: the professional's own client brief document in this conversation. */
    source_document_id: id.optional(),
    /** Client update. */
    tone: UpdateTone.optional(),
  })
  .strict();
export type StartProDraft = z.infer<typeof StartProDraft>;

/** `POST /conversations/:id/pro-documents`: from a done run, or blank for "Write it myself". */
export const CreateProDocument = z
  .object({ tool: ProTool, run_id: id.optional(), notes: z.string().max(PRO_NOTES_MAX).optional() })
  .strict();
export type CreateProDocument = z.infer<typeof CreateProDocument>;

export const PatchProDocument = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    body: z.union([ClientBriefBody, QuotationBody, ClientUpdateBody]).optional(),
  })
  .strict()
  .refine((v) => v.title !== undefined || v.body !== undefined, 'empty_patch');
export type PatchProDocument = z.infer<typeof PatchProDocument>;

/** `POST /pro-documents/:id/send`: the review tick is required (67, SC §12.5 rule 2). */
export const SendProDocument = z.object({ reviewed: z.literal(true) }).strict();
export type SendProDocument = z.infer<typeof SendProDocument>;

/** Why the tools are not offered in a conversation (D-TB-99). */
export const ProToolsUnavailable = z.enum([
  'not_professional',
  'not_verified',
  'conversation_closed',
  'blocked',
]);
export type ProToolsUnavailable = z.infer<typeof ProToolsUnavailable>;

/** A board shared in this conversation that the brief may read (text only). */
export const ProSharedBoard = z
  .object({ board_id: id, name: z.string().max(80), item_count: z.number().int().min(0) })
  .strict();
export type ProSharedBoard = z.infer<typeof ProSharedBoard>;

/** `GET /conversations/:id/pro-tools`. */
export const ProToolsStatus = z
  .object({
    available: z.boolean(),
    reason: ProToolsUnavailable.nullable(),
    client_name: z.string().max(80),
    tools: z
      .object({
        client_brief: AiCapabilityStatus,
        quotation: AiCapabilityStatus,
        client_update: AiCapabilityStatus,
      })
      .strict(),
    shared_boards: z.array(ProSharedBoard).max(50),
  })
  .strict();
export type ProToolsStatus = z.infer<typeof ProToolsStatus>;

// ---------------------------------------------------------------------------------------------
// The card in the conversation (D-TB-104)
// ---------------------------------------------------------------------------------------------

/** A snapshot written with the message; the document is locked once sent. */
export const DocumentCardPayload = z.discriminatedUnion('tool', [
  z
    .object({
      type: z.literal('document'),
      document_id: id,
      tool: z.literal('client_brief'),
      version: z.number().int().min(1),
      title: z.string().max(120),
      author_name: z.string().max(80),
      business_name: z.string().max(120).nullable(),
      made_with_ai: z.boolean(),
      sent_at: isoInstant,
      body: ClientBriefBody,
    })
    .strict(),
  z
    .object({
      type: z.literal('document'),
      document_id: id,
      tool: z.literal('quotation'),
      version: z.number().int().min(1),
      title: z.string().max(120),
      author_name: z.string().max(80),
      business_name: z.string().max(120).nullable(),
      made_with_ai: z.boolean(),
      sent_at: isoInstant,
      body: QuotationBody,
      totals: QuotationTotals,
    })
    .strict(),
  z
    .object({
      type: z.literal('document'),
      document_id: id,
      tool: z.literal('client_update'),
      version: z.number().int().min(1),
      title: z.string().max(120),
      author_name: z.string().max(80),
      business_name: z.string().max(120).nullable(),
      made_with_ai: z.boolean(),
      sent_at: isoInstant,
      body: ClientUpdateBody,
    })
    .strict(),
]);
export type DocumentCardPayload = z.infer<typeof DocumentCardPayload>;

/** The line an app that cannot draw a `document` card sees instead (D-TB-104). */
export const DOCUMENT_FALLBACK_TEXT = 'Shared a document. Update Tatva to open it.';
