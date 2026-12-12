import { GstMode, ProTool, QuotationUnit } from './pro-tools';
import { z } from './zod';

/**
 * Project record, Part 1 (Track A, PR-1; TATVA-DOCS/33-PROJECT-RECORD, corrected by
 * 17-BUILD-ROADMAP/phases/PROJECT-RECORD-PART-1/02-FACTS-DECISIONS-AND-DEFAULTS.md). A project is the shared
 * record of one home job between the homeowner and the professional of one conversation, with a versioned,
 * item-wise estimate. No money moves through Tatva: amounts are what the two people agreed, written down
 * (D-PR1-23). Units, the two-decimal quantity rule and the GST fields follow the TB-11 quotation
 * (D-PR1-07, D-PR1-08). Every shape here is new (D-FO-06). Behind `features.project_record` (off).
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

// ---------------------------------------------------------------------------------------------
// States and kinds (migration 0041)
// ---------------------------------------------------------------------------------------------

export const ProjectStatus = z.enum(['proposed', 'active', 'handover', 'closed', 'cancelled']);
export type ProjectStatus = z.infer<typeof ProjectStatus>;
/**
 * At most one project per conversation is open at a time (D-PR1-03). W4.02: a job waiting for handover
 * is still open (D-S2-4201).
 */
export const OPEN_PROJECT_STATUSES: readonly ProjectStatus[] = ['proposed', 'active', 'handover'];

export const EstimateStatus = z.enum([
  'draft',
  'sent',
  'accepted',
  'declined',
  'superseded',
  'withdrawn',
]);
export type EstimateStatus = z.infer<typeof EstimateStatus>;

export const LineKind = z.enum(['item', 'labour', 'material', 'service', 'other']);
export type LineKind = z.infer<typeof LineKind>;

export const ProjectEventKind = z.enum([
  'project_proposed',
  'estimate_sent',
  'estimate_accepted',
  'estimate_declined',
  'change_sent',
  'change_accepted',
  'project_cancelled',
  'project_updated',
  // Scenario 2 W4.04 (0115): agreed milestones. An older build shows these as "updated".
  'milestone_started',
  'milestone_submitted',
  'milestone_confirmed',
  'milestone_date_moved',
  'evidence_added',
  // Scenario 2 W4.01 (0117): the snag list. An older build shows these as "updated".
  'issue_raised',
  'issue_updated',
  'issue_fixed',
  'issue_accepted',
  'issue_reopened',
  'milestone_issue_raised',
  // Scenario 2 W4.02 (0120): structured handover. An older build shows these as "updated".
  'handover_requested',
  'handover_line_checked',
  'handover_withdrawn',
  'handover_returned',
  // Scenario 2 W4.03 (0122): the homeowner accepted handover and the job closed. An older build shows
  // this as "updated".
  'project_closed',
]);
export type ProjectEventKind = z.infer<typeof ProjectEventKind>;

export const ProjectCancelCode = z.enum(['by_homeowner', 'by_professional', 'account_closed']);
export type ProjectCancelCode = z.infer<typeof ProjectCancelCode>;

export const ProjectSide = z.enum(['homeowner', 'professional']);
export type ProjectSide = z.infer<typeof ProjectSide>;

/** What the viewer is waiting to do on a project (PR-01 and the Home rows). */
export const ProjectNeed = z.enum(['send_estimate', 'review_estimate', 'review_change']);
export type ProjectNeed = z.infer<typeof ProjectNeed>;

// ---------------------------------------------------------------------------------------------
// Limits, as the database checks them (0041)
// ---------------------------------------------------------------------------------------------

export const PROJECT_TITLE_MAX = 80;
export const PROJECT_NAME_MAX = 120;
export const ESTIMATE_LINES_MAX = 300;
export const ESTIMATE_TERMS_MAX = 2_000;
export const LINE_LABEL_MAX = 120;
export const LINE_ROOM_MAX = 60;
export const REASON_MIN = 5;
export const REASON_MAX = 280;
export const LINE_QUANTITY_MAX = 1_000_000;
/** Largest rate on one line, as the quotation: ₹1,00,00,00,000 in paise. */
export const LINE_RATE_MAX_PAISE = 10_000_000_000;

/**
 * Up to two decimals. Compared with a small tolerance, because `1.15 * 100` is 114.99999999999999 in
 * floating point and an exact comparison would refuse a valid quantity (PR1.2, D-PR1-36).
 */
const twoDecimals = (n: number) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

/** A quantity above 0, up to two decimals (D-PR1-07). */
export const LineQuantity = z
  .number()
  .gt(0)
  .max(LINE_QUANTITY_MAX)
  .refine(twoDecimals, 'two_decimals');

export const LineRatePaise = z.number().int().min(0).max(LINE_RATE_MAX_PAISE);

/** A GST rate from 0 to 28, up to two decimals (numeric(4,2) in the database). */
export const GstRatePercent = z.number().min(0).max(28).refine(twoDecimals, 'two_decimals');

const reason = z.string().trim().min(REASON_MIN).max(REASON_MAX);
const mm = z.number().int().min(1).max(100_000);

// ---------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------

/** Size and finish copied from a design object or typed by the professional (D-PR1-10). */
export const LineSpec = z
  .object({
    width_mm: mm.nullable().optional(),
    depth_mm: mm.nullable().optional(),
    height_mm: mm.nullable().optional(),
    material_id: z.string().max(80).nullable().optional(),
    material_label: z.string().max(120).nullable().optional(),
    finish: z.string().trim().max(120).nullable().optional(),
    note: z.string().trim().max(280).nullable().optional(),
  })
  .strict();
export type LineSpec = z.infer<typeof LineSpec>;

/** Where a line was filled from; never synced after the fill (D-PR1-06). */
export const LineSource = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('design'),
      design_project_id: id,
      version: z.number().int().min(1),
      scene_object_id: z.string().min(1).max(80),
      catalog_id: z.string().max(80).nullable(),
    })
    .strict(),
  z.object({ kind: z.literal('quotation'), document_id: id }).strict(),
  /** Scenario 2 W3.06: a line filled from the plan BOQ (the BOQ line id is its source_ref). */
  z
    .object({
      kind: z.literal('plan'),
      plan_id: id,
      plan_version: z.number().int().min(1),
      boq_line_id: z.string().min(1).max(160),
      /** True when the BOQ line rests on an estimated length ("measured from an estimate"). */
      caution: z.boolean(),
      rate_card_id: id.nullable(),
      band: z.enum(['low', 'high']).nullable(),
    })
    .strict(),
]);
export type LineSource = z.infer<typeof LineSource>;

/** A line as the professional writes it in the draft. `line_key` is kept from an earlier version. */
export const EstimateLineInput = z
  .object({
    line_key: id.optional(),
    room: z.string().trim().min(1).max(LINE_ROOM_MAX).nullable(),
    kind: LineKind,
    label: z.string().trim().min(1).max(LINE_LABEL_MAX),
    quantity: LineQuantity,
    unit: QuotationUnit,
    rate_paise: LineRatePaise,
    spec: LineSpec.nullable(),
    source: LineSource.nullable(),
  })
  .strict();
export type EstimateLineInput = z.infer<typeof EstimateLineInput>;

/** A stored line: numbered, keyed and with its amount. */
export const EstimateLine = EstimateLineInput.extend({
  line_no: z.number().int().min(1).max(ESTIMATE_LINES_MAX),
  line_key: id,
  amount_paise: z.number().int().min(0),
}).strict();
export type EstimateLine = z.infer<typeof EstimateLine>;

// ---------------------------------------------------------------------------------------------
// Totals and the version-to-version diff (pure)
// ---------------------------------------------------------------------------------------------

export const EstimateTotals = z
  .object({
    subtotal_paise: z.number().int().min(0),
    /** Null when no GST mode is set. */
    gst_paise: z.number().int().min(0).nullable(),
    total_paise: z.number().int().min(0),
  })
  .strict();
export type EstimateTotals = z.infer<typeof EstimateTotals>;

export interface EstimateGst {
  gst_mode: GstMode | null;
  gst_rate_percent: number | null;
}

/** Halves round away from zero, as PostgreSQL `round(numeric)`; all inputs here are 0 or more. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/**
 * A line's amount in whole paise: round(quantity x rate), exactly as the database check
 * `amount_paise = round(quantity * rate_paise)` computes it. Integer arithmetic, because
 * `1.15 * 10` is 11.4999... in floating point and would round the other way.
 */
export function estimateLineAmount(line: { quantity: number; rate_paise: number }): number {
  const hundredths = BigInt(Math.round(line.quantity * 100));
  return Number(divRound(hundredths * BigInt(line.rate_paise), 100n));
}

/**
 * Subtotal of every line; GST added when prices exclude it, or the part inside the total when they include
 * it; GST is null until a mode and a rate are both set (the quotation rule, D-PR1-08).
 */
export function computeTotals(
  lines: readonly { quantity: number; rate_paise: number }[],
  gst: EstimateGst,
): EstimateTotals {
  let subtotal = 0n;
  for (const line of lines) subtotal += BigInt(estimateLineAmount(line));
  const rate = gst.gst_rate_percent;
  let gstPaise: bigint | null = null;
  let total = subtotal;
  if (gst.gst_mode !== null && rate !== null) {
    const rateHundredths = BigInt(Math.round(rate * 100));
    if (gst.gst_mode === 'exclusive') {
      gstPaise = divRound(subtotal * rateHundredths, 10_000n);
      total = subtotal + gstPaise;
    } else {
      gstPaise = divRound(subtotal * rateHundredths, 10_000n + rateHundredths);
    }
  }
  return {
    subtotal_paise: Number(subtotal),
    gst_paise: gstPaise === null ? null : Number(gstPaise),
    total_paise: Number(total),
  };
}

export const EstimateLineField = z.enum([
  'room',
  'kind',
  'label',
  'quantity',
  'unit',
  'rate_paise',
  'amount_paise',
  'spec',
]);
export type EstimateLineField = z.infer<typeof EstimateLineField>;

export const EstimateDiff = z
  .object({
    from_version: z.number().int().min(1),
    to_version: z.number().int().min(1),
    added: z.array(EstimateLine),
    removed: z.array(EstimateLine),
    changed: z.array(
      z
        .object({
          line_key: id,
          fields: z.array(EstimateLineField).min(1),
          before: EstimateLine,
          after: EstimateLine,
        })
        .strict(),
    ),
    old_total_paise: z.number().int().min(0),
    new_total_paise: z.number().int().min(0),
  })
  .strict();
export type EstimateDiff = z.infer<typeof EstimateDiff>;

/** JSON with object keys sorted, so two specs with the same content compare equal. */
function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export interface DiffableEstimate {
  version: number;
  total_paise: number;
  lines: readonly EstimateLine[];
}

/**
 * Lines added, removed and changed from `from` to `to`, matched on `line_key` (never on position or label),
 * with the fields that changed. Order follows `to` for added and changed lines and `from` for removed ones.
 */
export function diffEstimates(from: DiffableEstimate, to: DiffableEstimate): EstimateDiff {
  const before = new Map(from.lines.map((l) => [l.line_key, l]));
  const after = new Map(to.lines.map((l) => [l.line_key, l]));
  const added: EstimateLine[] = [];
  const changed: EstimateDiff['changed'] = [];
  for (const line of to.lines) {
    const old = before.get(line.line_key);
    if (!old) {
      added.push(line);
      continue;
    }
    const fields = EstimateLineField.options.filter((f) =>
      f === 'spec' ? canonical(old.spec) !== canonical(line.spec) : old[f] !== line[f],
    );
    if (fields.length > 0)
      changed.push({ line_key: line.line_key, fields, before: old, after: line });
  }
  const removed = from.lines.filter((l) => !after.has(l.line_key));
  return {
    from_version: from.version,
    to_version: to.version,
    added,
    removed,
    changed,
    old_total_paise: from.total_paise,
    new_total_paise: to.total_paise,
  };
}

// ---------------------------------------------------------------------------------------------
// Agreed milestones (Scenario 2 W4.04, PR-2; migrations 0115, 0116)
// ---------------------------------------------------------------------------------------------

/**
 * A milestone is a stage both people agreed: a title, a planned date, the agreed condition and an
 * optional agreed amount. An agreed amount is a figure written down, never a payment: Tatva never
 * holds, collects or moves money (D-PR-01). Copy reads "Agreed amount", never pay now, amount due,
 * paid, release or escrow.
 */
export const MILESTONES_MAX = 50;
export const MILESTONE_TITLE_MAX = 80;
export const MILESTONE_CONDITION_MAX = 500;
export const MILESTONE_NOTE_MAX = 500;
export const EVIDENCE_CAPTION_MAX = 200;

const isoDate = z.iso.date();

export const MilestoneStatus = z.enum([
  'planned',
  'in_progress',
  'submitted',
  'confirmed',
  // Set by W4.01 (snag list) when the homeowner raises an issue on a submitted milestone.
  'issue_raised',
  // A later accepted estimate version removed it; the row and its history stay.
  'withdrawn',
]);
export type MilestoneStatus = z.infer<typeof MilestoneStatus>;

/** One proposed milestone in `PUT /projects/{id}/estimates/draft`. */
export const EstimateMilestoneInput = z
  .object({
    /** Stable across versions; absent for a new milestone (the server picks one). */
    milestone_key: id.optional(),
    title: z.string().trim().min(1).max(MILESTONE_TITLE_MAX),
    planned_date: isoDate,
    agreed_condition: z.string().trim().max(MILESTONE_CONDITION_MAX).optional(),
    agreed_amount_paise: z.number().int().min(0).max(LINE_RATE_MAX_PAISE).nullable().optional(),
  })
  .strict();
export type EstimateMilestoneInput = z.infer<typeof EstimateMilestoneInput>;

export const EstimateMilestone = z
  .object({
    seq: z.number().int().min(1).max(MILESTONES_MAX),
    milestone_key: id,
    title: z.string().max(MILESTONE_TITLE_MAX),
    planned_date: isoDate,
    agreed_condition: z.string().max(MILESTONE_CONDITION_MAX),
    agreed_amount_paise: z.number().int().min(0).nullable(),
  })
  .strict();
export type EstimateMilestone = z.infer<typeof EstimateMilestone>;

export interface MilestoneIssue {
  path: string;
  rule: 'amounts_over_total' | 'dates_out_of_order' | 'date_before_send' | 'milestone_key_repeated';
}

/**
 * The rules a version's milestones keep (W4.04 section D): the agreed amounts sum to at most the
 * version's total, the planned dates never go backwards in order, and none is before `notBefore`
 * (the send date, `YYYY-MM-DD`), and a key appears once.
 */
export function milestoneIssues(
  milestones: readonly {
    milestone_key?: string;
    planned_date: string;
    agreed_amount_paise?: number | null;
  }[],
  totalPaise: number,
  notBefore?: string,
): MilestoneIssue[] {
  const issues: MilestoneIssue[] = [];
  const sum = milestones.reduce((a, m) => a + (m.agreed_amount_paise ?? 0), 0);
  if (sum > totalPaise) issues.push({ path: '$.milestones', rule: 'amounts_over_total' });
  for (let i = 1; i < milestones.length; i += 1) {
    if (milestones[i]!.planned_date < milestones[i - 1]!.planned_date) {
      issues.push({ path: `$.milestones[${i}].planned_date`, rule: 'dates_out_of_order' });
      break;
    }
  }
  if (notBefore) {
    const i = milestones.findIndex((m) => m.planned_date < notBefore);
    if (i >= 0) issues.push({ path: `$.milestones[${i}].planned_date`, rule: 'date_before_send' });
  }
  const keys = milestones.map((m) => m.milestone_key).filter((k): k is string => !!k);
  if (new Set(keys).size !== keys.length) {
    issues.push({ path: '$.milestones', rule: 'milestone_key_repeated' });
  }
  return issues;
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The slip summary, computed and never typed: how many moves, and days from planned to current. */
export const MilestoneSlip = z
  .object({ moves: z.number().int().min(0), days: z.number().int() })
  .strict();
export type MilestoneSlip = z.infer<typeof MilestoneSlip>;

export const MilestoneDateChange = z
  .object({
    from_date: isoDate,
    to_date: isoDate,
    reason: z.string().max(REASON_MAX),
    created_at: isoInstant,
  })
  .strict();
export type MilestoneDateChange = z.infer<typeof MilestoneDateChange>;

/** A photo on a milestone. `path` is a short-lived signed path on the API, null when not servable. */
export const MilestoneEvidence = z
  .object({
    id,
    file_id: id,
    caption: z.string().max(EVIDENCE_CAPTION_MAX).nullable(),
    /** Who added it; null once that person left Tatva. */
    added_by: ProjectSide.nullable(),
    thumb_path: z.string().max(400).nullable(),
    display_path: z.string().max(400).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type MilestoneEvidence = z.infer<typeof MilestoneEvidence>;

export const Milestone = z
  .object({
    id,
    milestone_key: id,
    seq: z.number().int().min(1),
    title: z.string().max(MILESTONE_TITLE_MAX),
    agreed_condition: z.string().max(MILESTONE_CONDITION_MAX),
    agreed_amount_paise: z.number().int().min(0).nullable(),
    /** Fixed at the first accepted estimate. */
    planned_date: isoDate,
    /** The current date. */
    due_date: isoDate,
    status: MilestoneStatus,
    note: z.string().max(MILESTONE_NOTE_MAX).nullable(),
    estimate_version: z.number().int().min(1),
    started_at: isoInstant.nullable(),
    submitted_at: isoInstant.nullable(),
    confirmed_at: isoInstant.nullable(),
    slip: MilestoneSlip,
    evidence_count: z.number().int().min(0),
  })
  .strict();
export type Milestone = z.infer<typeof Milestone>;

export const MilestoneList = z.object({ data: z.array(Milestone).max(2000) }).strict();
export type MilestoneList = z.infer<typeof MilestoneList>;

/** `GET /projects/{id}/milestones/{mid}`: one milestone with its date history and photos. */
export const MilestoneDetail = Milestone.extend({
  date_changes: z.array(MilestoneDateChange).max(500),
  evidence: z.array(MilestoneEvidence).max(200),
}).strict();
export type MilestoneDetail = z.infer<typeof MilestoneDetail>;

export const SubmitMilestoneBody = z
  .object({ note: z.string().trim().min(1).max(MILESTONE_NOTE_MAX).optional() })
  .strict();
export type SubmitMilestoneBody = z.infer<typeof SubmitMilestoneBody>;

export const StartMilestoneBody = z.object({}).strict();
export type StartMilestoneBody = z.infer<typeof StartMilestoneBody>;

/** The wording version of the confirm sheet the homeowner read (core `milestoneConfirmWording`). */
export const ConfirmMilestoneBody = z
  .object({ wording_version: z.string().min(1).max(40) })
  .strict();
export type ConfirmMilestoneBody = z.infer<typeof ConfirmMilestoneBody>;

export const MoveMilestoneBody = z.object({ to_date: isoDate, reason }).strict();
export type MoveMilestoneBody = z.infer<typeof MoveMilestoneBody>;

/** `POST /projects/{id}/evidence`: a `project_evidence` photo on one milestone or one estimate line. */
export const AddEvidenceBody = z
  .object({
    file_id: id,
    milestone_id: id.optional(),
    line_key: id.optional(),
    caption: z.string().trim().min(1).max(EVIDENCE_CAPTION_MAX).optional(),
  })
  .strict()
  .refine((b) => (b.milestone_id === undefined) !== (b.line_key === undefined), {
    message: 'one_target',
    path: ['milestone_id'],
  });
export type AddEvidenceBody = z.infer<typeof AddEvidenceBody>;

export const ProjectEvidence = z
  .object({
    id,
    file_id: id,
    milestone_id: id.nullable(),
    line_key: id.nullable(),
    caption: z.string().max(EVIDENCE_CAPTION_MAX).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type ProjectEvidence = z.infer<typeof ProjectEvidence>;

/**
 * `POST /projects/{id}/nudge`: with a milestone, a reminder of that submitted milestone (W4.04); with
 * an issue, a reminder of that fixed snag waiting for the other side (W4.01). At most one of the two.
 */
export const NudgeProjectBody = z
  .object({ milestone_id: id.optional(), issue_id: id.optional() })
  .strict()
  .refine((b) => b.milestone_id === undefined || b.issue_id === undefined, {
    message: 'one_target',
    path: ['issue_id'],
  });
export type NudgeProjectBody = z.infer<typeof NudgeProjectBody>;

// ---------------------------------------------------------------------------------------------
// Snag list (Scenario 2 W4.01, PR-3; migrations 0117 to 0119)
// ---------------------------------------------------------------------------------------------

/**
 * A snag (a defect, with photos) or an issue (something either side must act on) on one job. One of
 * the job's two people owns it and has a due date. Status open -> in_progress -> fixed -> accepted,
 * or fixed -> reopened -> in_progress. Only the owner starts and fixes; only the other side accepts or
 * reopens. There is no automatic accept (D-PR-11). Overdue (due before today in India, not accepted)
 * is worked out on every read.
 */
export const ISSUE_TITLE_MAX = 120;
export const ISSUE_DETAIL_MAX = 2_000;
export const ISSUE_LOCATION_MAX = 120;
export const ISSUE_RESOLUTION_MAX = 500;
export const ISSUE_PHOTOS_MAX = 6;
export const ISSUE_ROOM_NAME_MAX = 40;

export const IssueKind = z.enum(['snag', 'issue']);
export type IssueKind = z.infer<typeof IssueKind>;
export const IssueSeverity = z.enum(['minor', 'major', 'critical']);
export type IssueSeverity = z.infer<typeof IssueSeverity>;
export const IssueStatus = z.enum(['open', 'in_progress', 'fixed', 'accepted', 'reopened']);
export type IssueStatus = z.infer<typeof IssueStatus>;
export const IssueFilter = z.enum(['open', 'overdue', 'resolved']);
export type IssueFilter = z.infer<typeof IssueFilter>;
export const EvidenceRole = z.enum(['report', 'fix']);
export type EvidenceRole = z.infer<typeof EvidenceRole>;

const photoIds = z.array(id).max(ISSUE_PHOTOS_MAX);

/** A room of the job's home project plan a snag can name (the plan's current version). */
export const IssueRoom = z
  .object({
    plan_id: id,
    plan_version: z.number().int().min(1),
    plan_room_id: z.string().min(1).max(64),
    name: z.string().max(ISSUE_ROOM_NAME_MAX),
  })
  .strict();
export type IssueRoom = z.infer<typeof IssueRoom>;

export const ProjectIssue = z
  .object({
    id,
    kind: IssueKind,
    title: z.string().max(ISSUE_TITLE_MAX),
    detail: z.string().max(ISSUE_DETAIL_MAX),
    severity: IssueSeverity,
    status: IssueStatus,
    /** The side that owns it; null once that person left Tatva. */
    owner: ProjectSide.nullable(),
    raised_by: ProjectSide.nullable(),
    fixed_by: ProjectSide.nullable(),
    due_date: isoDate,
    /** Due before today in India and not accepted. */
    overdue: z.boolean(),
    /** Whole days past the due date; 0 when not overdue. */
    days_overdue: z.number().int().min(0),
    milestone_id: id.nullable(),
    room: IssueRoom.nullable(),
    location_note: z.string().max(ISSUE_LOCATION_MAX).nullable(),
    resolution_note: z.string().max(ISSUE_RESOLUTION_MAX).nullable(),
    reopen_count: z.number().int().min(0),
    report_photo_count: z.number().int().min(0),
    fix_photo_count: z.number().int().min(0),
    started_at: isoInstant.nullable(),
    fixed_at: isoInstant.nullable(),
    accepted_at: isoInstant.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type ProjectIssue = z.infer<typeof ProjectIssue>;

/** `GET /projects/{id}/issues?filter=&kind=&cursor=`: newest first, and the rooms a snag can name. */
export const IssueListQuery = z
  .object({
    filter: IssueFilter.optional(),
    kind: IssueKind.optional(),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type IssueListQuery = z.infer<typeof IssueListQuery>;

export const IssueList = z
  .object({
    data: z.array(ProjectIssue).max(100),
    next_cursor: z.string().nullable(),
    /** Rooms of the job's linked plan; empty when the job has no plan (type a location instead). */
    rooms: z.array(IssueRoom).max(200),
  })
  .strict();
export type IssueList = z.infer<typeof IssueList>;

/** One status change of an issue, from its history rows. */
export const IssueStatusChange = z
  .object({
    kind: ProjectEventKind,
    from: IssueStatus.nullable(),
    to: IssueStatus.nullable(),
    by: ProjectSide.nullable(),
    reason: z.string().max(REASON_MAX).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type IssueStatusChange = z.infer<typeof IssueStatusChange>;

/** `GET /projects/{id}/issues/{iid}`: one issue with its photos and status history. */
export const IssueDetail = ProjectIssue.extend({
  photos: z.array(MilestoneEvidence.extend({ role: EvidenceRole }).strict()).max(200),
  history: z.array(IssueStatusChange).max(500),
}).strict();
export type IssueDetail = z.infer<typeof IssueDetail>;

/** `POST /projects/{id}/issues`. A snag needs 1 to 6 photos; a room or a typed location, not both. */
export const RaiseIssueBody = z
  .object({
    kind: IssueKind,
    title: z.string().trim().min(1).max(ISSUE_TITLE_MAX),
    detail: z.string().trim().max(ISSUE_DETAIL_MAX).optional(),
    severity: IssueSeverity,
    owner: ProjectSide,
    due_date: isoDate,
    milestone_id: id.optional(),
    plan_id: id.optional(),
    plan_version: z.number().int().min(1).optional(),
    plan_room_id: z.string().min(1).max(64).optional(),
    location_note: z.string().trim().min(1).max(ISSUE_LOCATION_MAX).optional(),
    file_ids: photoIds.default([]),
  })
  .strict()
  .refine((b) => b.kind !== 'snag' || b.file_ids.length >= 1, {
    message: 'photo_required',
    path: ['file_ids'],
  })
  .refine(
    (b) =>
      (b.plan_room_id === undefined) === (b.plan_id === undefined) &&
      (b.plan_id === undefined) === (b.plan_version === undefined),
    { message: 'room_incomplete', path: ['plan_room_id'] },
  )
  .refine((b) => b.plan_room_id === undefined || b.location_note === undefined, {
    message: 'one_location',
    path: ['location_note'],
  });
export type RaiseIssueBody = z.infer<typeof RaiseIssueBody>;

/** `PATCH /projects/{id}/issues/{iid}`: the raiser, while open. */
export const PatchIssueBody = z
  .object({
    title: z.string().trim().min(1).max(ISSUE_TITLE_MAX).optional(),
    detail: z.string().trim().max(ISSUE_DETAIL_MAX).optional(),
    severity: IssueSeverity.optional(),
    owner: ProjectSide.optional(),
    due_date: isoDate.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'empty', path: [] });
export type PatchIssueBody = z.infer<typeof PatchIssueBody>;

/** `POST /projects/{id}/issues/{iid}/fix`: the owner. A snag needs at least one fix photo. */
export const FixIssueBody = z
  .object({
    resolution_note: z.string().trim().min(1).max(ISSUE_RESOLUTION_MAX).optional(),
    file_ids: photoIds.default([]),
  })
  .strict();
export type FixIssueBody = z.infer<typeof FixIssueBody>;

export const ReopenIssueBody = z.object({ reason }).strict();
export type ReopenIssueBody = z.infer<typeof ReopenIssueBody>;

/** One row of ADM-PR-02, the staff overdue list (`GET /admin/projects/overdue-issues`). */
export const AdminOverdueIssue = z
  .object({
    id,
    project_id: id,
    project_title: z.string().max(PROJECT_TITLE_MAX),
    kind: IssueKind,
    title: z.string().max(ISSUE_TITLE_MAX),
    severity: IssueSeverity,
    status: IssueStatus,
    owner: ProjectSide.nullable(),
    due_date: isoDate,
    days_overdue: z.number().int().min(1),
  })
  .strict();
export type AdminOverdueIssue = z.infer<typeof AdminOverdueIssue>;

export const AdminOverdueIssueQuery = z.object({ cursor: z.string().max(200).optional() }).strict();
export type AdminOverdueIssueQuery = z.infer<typeof AdminOverdueIssueQuery>;

/** Most days overdue first. */
export const AdminOverdueIssueList = z
  .object({ data: z.array(AdminOverdueIssue).max(100), next_cursor: z.string().nullable() })
  .strict();
export type AdminOverdueIssueList = z.infer<typeof AdminOverdueIssueList>;

// ---------------------------------------------------------------------------------------------
// MVP-T17: the console project list (`GET /admin/projects/browse`), every job, newest first
// ---------------------------------------------------------------------------------------------

export const ADMIN_PROJECT_BROWSE_MAX = 50;

/** Filters by status, area (the enquiry's locality) and the India date the job was created. */
export const AdminProjectBrowseQuery = z
  .object({
    status: ProjectStatus.optional(),
    locality_id: id.optional(),
    created_from: isoDate.optional(),
    created_to: isoDate.optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_PROJECT_BROWSE_MAX).optional(),
  })
  .strict();
export type AdminProjectBrowseQuery = z.infer<typeof AdminProjectBrowseQuery>;

export const AdminProjectBrowseItem = z
  .object({
    id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    /** The locality named on the enquiry; null when none was given. */
    area: z.string().nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type AdminProjectBrowseItem = z.infer<typeof AdminProjectBrowseItem>;

export const AdminProjectBrowse = z
  .object({
    data: z.array(AdminProjectBrowseItem).max(ADMIN_PROJECT_BROWSE_MAX),
    next_cursor: z.string().nullable(),
  })
  .strict();
export type AdminProjectBrowse = z.infer<typeof AdminProjectBrowse>;

// ---------------------------------------------------------------------------------------------
// Structured handover and the handover pack (Scenario 2 W4.02, PR-3; migrations 0120, 0121)
// ---------------------------------------------------------------------------------------------

/**
 * The professional asks for handover of an active job once every snag and issue is accepted and an
 * estimate is agreed (D-PR-13). Each line of the accepted estimate is then checked as agreed, changed
 * or not done, with a note. Outstanding items, which accepted version changed a line, and whether the
 * job is ready are worked out on every read from the stored rows, never typed. The homeowner adding a
 * snag, or the professional withdrawing, returns the job to active. Acceptance closes it (W4.03).
 */
export const HANDOVER_NOTE_MAX = 1_000;
export const HANDOVER_LINE_NOTE_MAX = 280;
/** Handover packs one job may ask for in a day (code default; `limits.rate.project_export_per_day`). */
export const PROJECT_EXPORTS_PER_DAY = 10;

export const HandoverResult = z.enum(['as_agreed', 'changed', 'not_done']);
export type HandoverResult = z.infer<typeof HandoverResult>;

/** `POST /projects/{id}/handover/request`: the professional's care and warranty note, optional. */
export const RequestHandoverBody = z
  .object({ handover_note: z.string().trim().max(HANDOVER_NOTE_MAX).optional() })
  .strict();
export type RequestHandoverBody = z.infer<typeof RequestHandoverBody>;

export const WithdrawHandoverBody = z.object({}).strict();
export type WithdrawHandoverBody = z.infer<typeof WithdrawHandoverBody>;

/** `PUT /projects/{id}/handover/lines/{lineKey}`: the professional's result for one line. */
export const CheckHandoverLineBody = z
  .object({
    result: HandoverResult,
    note: z.string().trim().max(HANDOVER_LINE_NOTE_MAX).optional(),
  })
  .strict();
export type CheckHandoverLineBody = z.infer<typeof CheckHandoverLineBody>;

/** Why a handover request is refused (the `blocking` list of a 409 PROJECT_STATE `not_ready`). */
export const HandoverBlockingReason = z.enum([
  'not_active',
  'no_accepted_estimate',
  'change_waiting',
  'open_issue',
]);
export type HandoverBlockingReason = z.infer<typeof HandoverBlockingReason>;

export const HandoverBlockingItem = z
  .object({
    reason: HandoverBlockingReason,
    /** The issue (open_issue) or null. `title` is null in an error (details never carry member text). */
    ref_id: id.nullable(),
    title: z.string().max(ISSUE_TITLE_MAX).nullable(),
    status: z.string().max(20).nullable(),
  })
  .strict();
export type HandoverBlockingItem = z.infer<typeof HandoverBlockingItem>;

/** One line of the accepted estimate with the professional's check. */
export const HandoverLine = z
  .object({
    line_key: id,
    line_no: z.number().int().min(1),
    room: z.string().max(LINE_ROOM_MAX).nullable(),
    label: z.string().max(LINE_LABEL_MAX),
    quantity: z.number().min(0),
    unit: QuotationUnit,
    amount_paise: z.number().int().min(0),
    /** The accepted version the line was taken from. */
    estimate_version: z.number().int().min(1),
    result: HandoverResult.nullable(),
    note: z.string().max(HANDOVER_LINE_NOTE_MAX).nullable(),
    checked_at: isoInstant.nullable(),
    /**
     * The newest accepted version in which the line's label, quantity, unit, rate or amount differed
     * from the accepted version before it; null when unchanged since first agreed. Computed by the
     * server from the line history; the client never sends it.
     */
    changed_in_version: z.number().int().min(2).nullable(),
  })
  .strict();
export type HandoverLine = z.infer<typeof HandoverLine>;

/** Lines grouped by room, in estimate order; lines with no room come under `room: null`. */
export const HandoverRoom = z
  .object({ room: z.string().max(LINE_ROOM_MAX).nullable(), lines: z.array(HandoverLine) })
  .strict();
export type HandoverRoom = z.infer<typeof HandoverRoom>;

export const HandoverOutstandingKind = z.enum([
  'line_unchecked',
  'line_not_done',
  'issue_open',
  'milestone_open',
]);
export type HandoverOutstandingKind = z.infer<typeof HandoverOutstandingKind>;

/** Something still open at handover, worked out on read. `ref_id` is a line key, issue or milestone. */
export const HandoverOutstandingItem = z
  .object({
    kind: HandoverOutstandingKind,
    ref_id: id,
    title: z.string().max(LINE_LABEL_MAX),
    status: z.string().max(20).nullable(),
  })
  .strict();
export type HandoverOutstandingItem = z.infer<typeof HandoverOutstandingItem>;

/** An approvals row of the job (W0.04): the estimate decisions and the milestone confirmations. */
export const HandoverApproval = z
  .object({
    id,
    subject: z.enum(['estimate', 'milestone']),
    /** The estimate version (estimate) or the accepted version the milestone was confirmed under. */
    version: z.number().int().min(0),
    /** The milestone's title (milestone rows); null for an estimate. */
    milestone_title: z.string().max(MILESTONE_TITLE_MAX).nullable(),
    decision: z.enum(['approved', 'rejected', 'withdrawn', 'superseded']),
    approver_role: ProjectSide,
    approver_name: z.string().max(PROJECT_NAME_MAX),
    decided_at: isoInstant,
  })
  .strict();
export type HandoverApproval = z.infer<typeof HandoverApproval>;

/** A document the professional sent in the job's conversation (briefs, quotations, updates). */
export const HandoverDocument = z
  .object({
    id,
    kind: ProTool,
    title: z.string().max(120),
    version: z.number().int().min(1),
    sent_at: isoInstant,
  })
  .strict();
export type HandoverDocument = z.infer<typeof HandoverDocument>;

export const HandoverIssue = z
  .object({
    id,
    kind: IssueKind,
    title: z.string().max(ISSUE_TITLE_MAX),
    status: IssueStatus,
    severity: IssueSeverity,
    accepted_at: isoInstant.nullable(),
  })
  .strict();
export type HandoverIssue = z.infer<typeof HandoverIssue>;

export const HandoverMilestone = z
  .object({
    id,
    title: z.string().max(MILESTONE_TITLE_MAX),
    status: MilestoneStatus,
    planned_date: isoDate,
    due_date: isoDate,
    /** How many times the date moved. */
    moves: z.number().int().min(0),
    /** Each move, oldest first. */
    date_changes: z
      .array(z.object({ from_date: isoDate, to_date: isoDate, created_at: isoInstant }).strict())
      .max(500),
    confirmed_at: isoInstant.nullable(),
  })
  .strict();
export type HandoverMilestone = z.infer<typeof HandoverMilestone>;

export const ProjectExportStatus = z.enum(['queued', 'rendering', 'ready', 'failed']);
export type ProjectExportStatus = z.infer<typeof ProjectExportStatus>;
export const ProjectExportStage = z.enum([
  'queued',
  'reading_record',
  'drawing_pages',
  'writing_file',
  'ready',
  'failed',
]);
export type ProjectExportStage = z.infer<typeof ProjectExportStage>;

/**
 * A handover pack PDF request. While ready and the file is still held, `url` is a short-lived signed
 * download link (only ever given to the job's two people) and `content_hash` the SHA-256 of the PDF.
 */
export const ProjectExport = z
  .object({
    id,
    project_id: id,
    status: ProjectExportStatus,
    stage: ProjectExportStage,
    progress_done: z.number().int().min(0),
    progress_total: z.number().int().min(0),
    page_count: z.number().int().min(0).nullable(),
    byte_size: z.number().int().min(0).nullable(),
    file_id: id.nullable(),
    content_hash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    error_code: z.enum(['render', 'project_gone', 'stuck']).nullable(),
    file_name: z.string().max(200),
    url: z.string().nullable(),
    url_expires_at: isoInstant.nullable(),
    /** Whether the viewer asked for it. */
    mine: z.boolean(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type ProjectExport = z.infer<typeof ProjectExport>;

export const CreateProjectExportBody = z.object({}).strict();
export type CreateProjectExportBody = z.infer<typeof CreateProjectExportBody>;

/**
 * `GET /projects/{id}/handover`: either side, in active (status shows "not requested"), handover and
 * closed. `ready` is true when there is nothing outstanding.
 */
export const HandoverSummary = z
  .object({
    project_id: id,
    status: ProjectStatus,
    title: z.string().max(PROJECT_TITLE_MAX),
    professional_name: z.string().max(PROJECT_NAME_MAX),
    homeowner_name: z.string().max(PROJECT_NAME_MAX),
    requested_at: isoInstant.nullable(),
    /** The professional's care and warranty note. */
    handover_note: z.string().max(HANDOVER_NOTE_MAX).nullable(),
    accepted_estimate_version: z.number().int().min(1).nullable(),
    rooms: z.array(HandoverRoom),
    line_count: z.number().int().min(0),
    checked_count: z.number().int().min(0),
    outstanding: z.array(HandoverOutstandingItem),
    outstanding_count: z.number().int().min(0),
    ready: z.boolean(),
    approvals: z.array(HandoverApproval).max(2000),
    documents: z.array(HandoverDocument).max(500),
    issues: z.array(HandoverIssue).max(2000),
    milestones: z.array(HandoverMilestone).max(2000),
    latest_export: ProjectExport.nullable(),
    /** "Tatva records what you and {professional} agreed. Tatva does not collect, hold or release money." */
    no_money_line: z.string().max(300),
  })
  .strict();
export type HandoverSummary = z.infer<typeof HandoverSummary>;

/** The fixed line on PR-06 and on every page of the pack (33/02 section 3, D-PR1-23; F-PR-3 counsel). */
export function handoverNoMoneyLine(professionalName: string): string {
  return `Tatva records what you and ${professionalName} agreed. Tatva does not collect, hold or release money.`;
}

/** One line of one accepted version, as `handoverChangedInVersion` compares it. */
export interface AcceptedLine {
  version: number;
  line_key: string;
  label: string;
  quantity: number;
  unit: string;
  rate_paise: number;
  amount_paise: number;
}

/**
 * For each line key, the newest accepted version in which its label, quantity, unit, rate or amount
 * differs from the accepted version before it that also held the line; null when unchanged since first
 * agreed. Room, kind and spec changes are not counted (what was delivered is the line itself). Versions
 * must be accepted ones only (declined and withdrawn versions are not in the history).
 */
export function handoverChangedInVersion(
  lines: readonly AcceptedLine[],
): Map<string, number | null> {
  const byKey = new Map<string, AcceptedLine[]>();
  for (const l of [...lines].sort((a, b) => a.version - b.version)) {
    const list = byKey.get(l.line_key) ?? [];
    list.push(l);
    byKey.set(l.line_key, list);
  }
  const out = new Map<string, number | null>();
  for (const [key, history] of byKey) {
    let changed: number | null = null;
    for (let i = 1; i < history.length; i += 1) {
      const a = history[i - 1]!;
      const b = history[i]!;
      if (
        a.label !== b.label ||
        a.quantity !== b.quantity ||
        a.unit !== b.unit ||
        a.rate_paise !== b.rate_paise ||
        a.amount_paise !== b.amount_paise
      )
        changed = b.version;
    }
    out.set(key, changed);
  }
  return out;
}

/**
 * What is still open at handover: lines not yet checked, lines not done, snags and issues not accepted,
 * and milestones neither confirmed nor withdrawn. Lines first in estimate order, then issues, then
 * milestones.
 */
export function handoverOutstanding(input: {
  lines: readonly Pick<HandoverLine, 'line_key' | 'label' | 'result'>[];
  issues: readonly Pick<HandoverIssue, 'id' | 'title' | 'status'>[];
  milestones: readonly Pick<HandoverMilestone, 'id' | 'title' | 'status'>[];
}): HandoverOutstandingItem[] {
  const out: HandoverOutstandingItem[] = [];
  for (const l of input.lines) {
    if (l.result === null)
      out.push({ kind: 'line_unchecked', ref_id: l.line_key, title: l.label, status: null });
    else if (l.result === 'not_done')
      out.push({ kind: 'line_not_done', ref_id: l.line_key, title: l.label, status: 'not_done' });
  }
  for (const i of input.issues)
    if (i.status !== 'accepted')
      out.push({ kind: 'issue_open', ref_id: i.id, title: i.title, status: i.status });
  for (const m of input.milestones)
    if (m.status !== 'confirmed' && m.status !== 'withdrawn')
      out.push({ kind: 'milestone_open', ref_id: m.id, title: m.title, status: m.status });
  return out;
}

/** Lines grouped by room in estimate order (the first appearance of a room fixes its place). */
export function handoverRooms(lines: readonly HandoverLine[]): HandoverRoom[] {
  const rooms: HandoverRoom[] = [];
  const index = new Map<string | null, HandoverRoom>();
  for (const l of [...lines].sort((a, b) => a.line_no - b.line_no)) {
    let r = index.get(l.room);
    if (!r) {
      r = { room: l.room, lines: [] };
      index.set(l.room, r);
      rooms.push(r);
    }
    r.lines.push(l);
  }
  return rooms;
}

/** "Kitchen and living room, handover pack.pdf", safe for a phone's or a laptop's file system. */
export function handoverPackFileName(title: string): string {
  const safe = [...title]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe || 'Job'}, handover pack.pdf`;
}

// ---------------------------------------------------------------------------------------------
// Controlled job closure (Scenario 2 W4.03, PR-3; migrations 0122, 0123)
// ---------------------------------------------------------------------------------------------

/**
 * The homeowner accepts handover, which closes the job: only from handover, only when the closure list
 * is complete, and only against the accepted version on her screen. Closed is final (no reopen); every
 * record stays, read only, and the handover pack stays available to both sides. Tatva AI never closes.
 */
export const CloseProjectBody = z
  .object({
    /** The accepted estimate version on the homeowner's screen; another gives ESTIMATE_STALE. */
    accepted_estimate_version: z.number().int().min(1),
    /** The handover pack she saw, if any: it must be the latest ready one (else ESTIMATE_STALE). */
    pack_content_hash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    /** The wording version she read (`handover-accept-v1`); another is VALIDATION_FAILED. */
    wording_version: z.string().min(1).max(40),
  })
  .strict();
export type CloseProjectBody = z.infer<typeof CloseProjectBody>;

/** What a job needs before it can close, one row each, in this order. */
export const ClosureItemKind = z.enum([
  'handover_requested',
  'estimate_accepted',
  'line_checked',
  'issue_accepted',
  'milestone_confirmed',
]);
export type ClosureItemKind = z.infer<typeof ClosureItemKind>;

/**
 * One closure check. `id` is the line key, issue or milestone (null for the job-level rows); `status`
 * is the line result or the issue or milestone state. A line marked not done counts as checked: it can
 * close only because the homeowner sees it on the confirm sheet and in the hashed approval.
 */
export const ClosureItem = z
  .object({
    kind: ClosureItemKind,
    id: id.nullable(),
    label: z.string().max(200),
    done: z.boolean(),
    status: z.string().max(20).nullable(),
  })
  .strict();
export type ClosureItem = z.infer<typeof ClosureItem>;

/** A missing item in a 409 PROJECT_STATE `close_blocked` (ids and states only, never member text). */
export const CloseBlockedItem = ClosureItem.pick({ kind: true, id: true, status: true }).strict();
export type CloseBlockedItem = z.infer<typeof CloseBlockedItem>;

/**
 * `GET /projects/{id}/closure` (either side) and the answer to `POST /projects/{id}/close`. `ready` is
 * true only in handover with every item done. `wording` is what the homeowner reads and accepts.
 */
export const ProjectClosure = z
  .object({
    project_id: id,
    status: ProjectStatus,
    ready: z.boolean(),
    items: z.array(ClosureItem).max(5_000),
    missing_count: z.number().int().min(0),
    /** Lines marked not done; stated on the confirm sheet. */
    not_done_count: z.number().int().min(0),
    accepted_estimate_version: z.number().int().min(1).nullable(),
    /** The SHA-256 of the latest ready handover pack, to send back as `pack_content_hash`. */
    latest_pack_hash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    closed_at: isoInstant.nullable(),
    /** The homeowner's acceptance once closed. */
    approval: z
      .object({
        id,
        approver_name: z.string().max(PROJECT_NAME_MAX),
        decided_at: isoInstant,
        wording_version: z.string().max(40),
      })
      .strict()
      .nullable(),
    wording_version: z.string().max(40),
    wording: z.string().max(600),
    /** "Tatva records what you and {professional} agreed. Tatva does not collect, hold or release money." */
    no_money_line: z.string().max(300),
  })
  .strict();
export type ProjectClosure = z.infer<typeof ProjectClosure>;

/**
 * The closure list from the handover record: the job asked for handover, an estimate agreed, every
 * line checked (not done allowed), every snag and issue accepted, every milestone confirmed or
 * withdrawn. Shared by the API, the console and the phone so they cannot drift.
 */
export function projectClosureItems(input: {
  status: ProjectStatus;
  accepted_estimate_version: number | null;
  lines: readonly Pick<HandoverLine, 'line_key' | 'label' | 'result'>[];
  issues: readonly Pick<HandoverIssue, 'id' | 'title' | 'status'>[];
  milestones: readonly Pick<HandoverMilestone, 'id' | 'title' | 'status'>[];
}): ClosureItem[] {
  const out: ClosureItem[] = [
    {
      kind: 'handover_requested',
      id: null,
      label: 'Handover requested',
      done: input.status === 'handover' || input.status === 'closed',
      status: input.status,
    },
    {
      kind: 'estimate_accepted',
      id: null,
      label: 'An estimate agreed',
      done: input.accepted_estimate_version !== null,
      status: null,
    },
  ];
  for (const l of input.lines)
    out.push({
      kind: 'line_checked',
      id: l.line_key,
      label: l.label,
      done: l.result !== null,
      status: l.result,
    });
  for (const i of input.issues)
    out.push({
      kind: 'issue_accepted',
      id: i.id,
      label: i.title,
      done: i.status === 'accepted',
      status: i.status,
    });
  for (const m of input.milestones)
    out.push({
      kind: 'milestone_confirmed',
      id: m.id,
      label: m.title,
      done: m.status === 'confirmed' || m.status === 'withdrawn',
      status: m.status,
    });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Estimates
// ---------------------------------------------------------------------------------------------

/** `PUT /projects/{id}/estimates/draft`: replaces the whole draft (D-PR1-13). */
export const EstimateDraftBody = z
  .object({
    title: z.string().trim().min(1).max(PROJECT_TITLE_MAX).optional(),
    lines: z.array(EstimateLineInput).max(ESTIMATE_LINES_MAX),
    payment_terms: z.string().max(ESTIMATE_TERMS_MAX),
    gst_mode: GstMode.nullable(),
    gst_rate_percent: GstRatePercent.nullable(),
    /**
     * W4.04: the milestones proposed with this version. Absent leaves the draft's milestones as they
     * are (installed apps send none); an empty list clears them.
     */
    milestones: z.array(EstimateMilestoneInput).max(MILESTONES_MAX).optional(),
  })
  .strict()
  .refine((b) => b.gst_rate_percent === null || b.gst_mode !== null, {
    message: 'gst_mode_required',
    path: ['gst_mode'],
  });
export type EstimateDraftBody = z.infer<typeof EstimateDraftBody>;

/** `POST /projects/{id}/estimates/draft/send`: a reason is needed from version 2. */
export const SendEstimateBody = z.object({ change_reason: reason.optional() }).strict();
export type SendEstimateBody = z.infer<typeof SendEstimateBody>;

export const Estimate = z
  .object({
    version: z.number().int().min(1),
    status: EstimateStatus,
    payment_terms: z.string().max(ESTIMATE_TERMS_MAX),
    change_reason: z.string().max(REASON_MAX).nullable(),
    gst_mode: GstMode.nullable(),
    gst_rate_percent: z.number().min(0).max(28).nullable(),
    ...EstimateTotals.shape,
    lines: z.array(EstimateLine).max(ESTIMATE_LINES_MAX),
    /** W4.04: the milestones proposed with this version, in order. */
    milestones: z.array(EstimateMilestone).max(MILESTONES_MAX),
    sent_at: isoInstant.nullable(),
    decided_at: isoInstant.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type Estimate = z.infer<typeof Estimate>;

export const EstimateSummary = z
  .object({
    version: z.number().int().min(1),
    status: EstimateStatus,
    total_paise: z.number().int().min(0),
    line_count: z.number().int().min(0).max(ESTIMATE_LINES_MAX),
    sent_at: isoInstant.nullable(),
    decided_at: isoInstant.nullable(),
  })
  .strict();
export type EstimateSummary = z.infer<typeof EstimateSummary>;

export const EstimateList = z.object({ data: z.array(EstimateSummary).max(999) }).strict();
export type EstimateList = z.infer<typeof EstimateList>;

/**
 * Accept or decline: the version and its total as the homeowner saw them. The server refuses with
 * ESTIMATE_STALE unless it is the newest `sent` version with that total (D-PR1-12).
 */
export const AcceptEstimateBody = z
  .object({ version: z.number().int().min(1), total_paise: z.number().int().min(0) })
  .strict();
export type AcceptEstimateBody = z.infer<typeof AcceptEstimateBody>;
export const DeclineEstimateBody = AcceptEstimateBody;
export type DeclineEstimateBody = AcceptEstimateBody;

/** Fill from design reads only the version the homeowner linked; there is nothing to choose (D-PR1-10). */
export const FillFromDesignBody = z.object({}).strict();
export type FillFromDesignBody = z.infer<typeof FillFromDesignBody>;

/** A `quotation` document this professional sent in this conversation (D-PR1-10). */
export const FillFromQuotationBody = z.object({ document_id: id }).strict();
export type FillFromQuotationBody = z.infer<typeof FillFromQuotationBody>;

// ---------------------------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------------------------

export const ProjectDesignLink = z
  .object({ design_project_id: id, version: z.number().int().min(1) })
  .strict();
export type ProjectDesignLink = z.infer<typeof ProjectDesignLink>;

export const Project = z
  .object({
    id,
    conversation_id: id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    my_side: ProjectSide,
    /** The business name snapshot taken at the first send; null before it (D-PR1-15). */
    professional_name: z.string().max(PROJECT_NAME_MAX).nullable(),
    homeowner: z
      .object({ display_name: z.string().max(PROJECT_NAME_MAX), is_former_member: z.boolean() })
      .strict(),
    design: ProjectDesignLink.nullable(),
    board_id: id.nullable(),
    accepted_estimate_version: z.number().int().min(1).nullable(),
    accepted_at: isoInstant.nullable(),
    closed_at: isoInstant.nullable(),
    cancelled_at: isoInstant.nullable(),
    cancel_code: ProjectCancelCode.nullable(),
    cancel_reason: z.string().max(REASON_MAX).nullable(),
    /** The newest version the viewer may see (drafts only to the professional). */
    current_estimate: EstimateSummary.nullable(),
    needs_me: z.array(ProjectNeed).max(ProjectNeed.options.length),
    /** A block between the pair freezes the project: readable, no new actions. */
    frozen: z.boolean(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type Project = z.infer<typeof Project>;

export const ProjectSummary = z
  .object({
    id,
    conversation_id: id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    my_side: ProjectSide,
    /** The other side's name as the viewer sees it ("Former member" after an erasure). */
    counterpart_name: z.string().max(PROJECT_NAME_MAX),
    current_version: z.number().int().min(1).nullable(),
    current_total_paise: z.number().int().min(0).nullable(),
    needs_me: z.array(ProjectNeed).max(ProjectNeed.options.length),
    updated_at: isoInstant,
  })
  .strict();
export type ProjectSummary = z.infer<typeof ProjectSummary>;

export const ProjectListQuery = z
  .object({
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional(),
  })
  .strict();
export type ProjectListQuery = z.infer<typeof ProjectListQuery>;

export const ProjectList = z
  .object({ data: z.array(ProjectSummary).max(20), next_cursor: z.string().nullable() })
  .strict();
export type ProjectList = z.infer<typeof ProjectList>;

// ---------------------------------------------------------------------------------------------
// P0.2 activity: `GET /projects/{id}/activity`, the job's history read from `project_events` (the
// append-only log every project write already fills in its own transaction). Newest first. Each row
// is rebuilt from an allowlist per kind, never the stored payload: no free text, and nothing the
// reader's side cannot already see (the professional's draft-estimate work is not shown to the
// homeowner). Event kinds and where each is written: apps/api/src/modules/project-record/ACTIVITY.md.

export const PROJECT_ACTIVITY_PAGE_MAX = 50;

/** The area of the job a row is about, for the Activity screen's filters. */
export const ProjectActivityGroup = z.enum([
  'project',
  'estimate',
  'milestone',
  'issue',
  'handover',
]);
export type ProjectActivityGroup = z.infer<typeof ProjectActivityGroup>;

export const ProjectActivityQuery = z
  .object({
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(PROJECT_ACTIVITY_PAGE_MAX).optional(),
  })
  .strict();
export type ProjectActivityQuery = z.infer<typeof ProjectActivityQuery>;

const ActivityRef = z.object({ id, title: z.string().max(ISSUE_TITLE_MAX).nullable() }).strict();

export const ProjectActivityItem = z
  .object({
    id,
    kind: ProjectEventKind,
    group: ProjectActivityGroup,
    /** Null for a row the system wrote (the deletion job's cancel) or a person no longer on the job. */
    actor: z
      .object({
        side: ProjectSide,
        display_name: z.string().max(PROJECT_NAME_MAX),
        is_me: z.boolean(),
      })
      .strict()
      .nullable(),
    /** The estimate version (sent, accepted, declined, closed) or the linked design version. */
    version: z.number().int().min(1).nullable(),
    /** `project_updated` only: what changed (`created`, `title`, `board`, `design`, or a draft fill). */
    fields: z.array(z.string().max(40)).max(8),
    milestone: ActivityRef.nullable(),
    issue: ActivityRef.nullable(),
    /** A status move (issue, job, handover line); null when the kind has none. */
    from: z.string().max(20).nullable(),
    to: z.string().max(20).nullable(),
    /** `milestone_date_moved` only. */
    from_date: isoDate.nullable(),
    to_date: isoDate.nullable(),
    cancel_code: ProjectCancelCode.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type ProjectActivityItem = z.infer<typeof ProjectActivityItem>;

export const ProjectActivityPage = z
  .object({
    data: z.array(ProjectActivityItem).max(PROJECT_ACTIVITY_PAGE_MAX),
    next_cursor: z.string().nullable(),
  })
  .strict();
export type ProjectActivityPage = z.infer<typeof ProjectActivityPage>;

/**
 * `POST /conversations/{id}/projects`: a project with an empty draft (professional only). `board_id` is a
 * board shared in this conversation as a `board` card (PR1.2, D-PR1-26).
 */
export const CreateProjectBody = z
  .object({
    title: z.string().trim().min(1).max(PROJECT_TITLE_MAX),
    board_id: id.optional(),
    /**
     * W0.03: the homeowner's home project this job hangs from. It must be owned by the
     * conversation's homeowner (409 PROJECT_MISMATCH otherwise). Required once
     * `projects.job_home_project` says so (after the job backfill reports zero unexplained jobs).
     */
    home_project_id: id.optional(),
  })
  .strict();
export type CreateProjectBody = z.infer<typeof CreateProjectBody>;

/** `PATCH /projects/{id}`: the professional while `proposed`; a board shared in this conversation. */
export const PatchProjectBody = z
  .object({
    title: z.string().trim().min(1).max(PROJECT_TITLE_MAX).optional(),
    board_id: id.nullable().optional(),
  })
  .strict();
export type PatchProjectBody = z.infer<typeof PatchProjectBody>;

/** The homeowner links one of their own designs (its newest version) or clears it (D-PR1-09). */
export const LinkProjectDesignBody = z.object({ design_project_id: id.nullable() }).strict();
export type LinkProjectDesignBody = z.infer<typeof LinkProjectDesignBody>;

/** A reason is required to cancel an `active` project, optional while `proposed` (D-PR1-22). */
export const CancelProjectBody = z.object({ reason: reason.optional() }).strict();
export type CancelProjectBody = z.infer<typeof CancelProjectBody>;

// ---------------------------------------------------------------------------------------------
// The card in the conversation (D-PR1-05)
// ---------------------------------------------------------------------------------------------

export const ProjectEventCardPayload = z
  .object({
    type: z.literal('project_event'),
    event_id: id,
    project_id: id,
    kind: ProjectEventKind,
    title: z.string().max(PROJECT_TITLE_MAX),
    version: z.number().int().min(1).optional(),
    total_paise: z.number().int().min(0).optional(),
    professional_name: z.string().max(PROJECT_NAME_MAX),
    /** The change reason (change_sent) or the cancel reason (project_cancelled), when given (D-PR1-27). */
    reason: z.string().max(REASON_MAX).optional(),
    /** Who cancelled (project_cancelled); a card written by the deletion job has none (D-PR1-27). */
    cancel_code: ProjectCancelCode.optional(),
    /** W4.04: the milestone a milestone card is about, its title and, for a date move, the dates. */
    milestone_id: id.optional(),
    milestone_title: z.string().max(MILESTONE_TITLE_MAX).optional(),
    from_date: isoDate.optional(),
    to_date: isoDate.optional(),
    /** W4.01: the issue an issue card is about, and its title. */
    issue_id: id.optional(),
    issue_title: z.string().max(ISSUE_TITLE_MAX).optional(),
  })
  .strict();
export type ProjectEventCardPayload = z.infer<typeof ProjectEventCardPayload>;

/** Shown for a professional with no business name snapshot, or after an erasure under F-PR-5 (b). */
export const FORMER_PROFESSIONAL_NAME = 'Former member';

/**
 * The plain line written as the message body, which an older build shows as text instead of the card
 * (D-PR1-05). States the change as a fact; never says paid, due or anything about money moving.
 */
export function projectEventFallbackText(
  kind: ProjectEventKind,
  names: { actor: string; title: string },
): string {
  const { actor, title } = names;
  const tail = 'Update Tatva to open it.';
  const line = (() => {
    switch (kind) {
      case 'project_proposed':
        return `${actor} started a project: ${title}.`;
      case 'estimate_sent':
        return `${actor} sent an estimate for ${title}.`;
      case 'estimate_accepted':
        return `${actor} accepted the estimate for ${title}.`;
      case 'estimate_declined':
        return `${actor} declined the estimate for ${title}.`;
      case 'change_sent':
        return `${actor} sent a change to the estimate for ${title}.`;
      case 'change_accepted':
        return `${actor} accepted the change to the estimate for ${title}.`;
      case 'project_cancelled':
        return `${title} was cancelled.`;
      case 'project_updated':
        return `${actor} updated ${title}.`;
      case 'milestone_started':
        return `${actor} started a milestone of ${title}.`;
      case 'milestone_submitted':
        return `${actor} submitted a milestone of ${title} for confirmation.`;
      case 'milestone_confirmed':
        return `${actor} confirmed a milestone of ${title}.`;
      case 'milestone_date_moved':
        return `${actor} moved a milestone date of ${title}.`;
      case 'evidence_added':
        return `${actor} added photos to ${title}.`;
      case 'issue_raised':
        return `${actor} added a snag to ${title}.`;
      case 'issue_updated':
        return `${actor} updated a snag of ${title}.`;
      case 'issue_fixed':
        return `${actor} marked a snag of ${title} fixed.`;
      case 'issue_accepted':
        return `${actor} accepted a fixed snag of ${title}.`;
      case 'issue_reopened':
        return `${actor} reopened a snag of ${title}.`;
      case 'milestone_issue_raised':
        return `${actor} raised an issue on a milestone of ${title}.`;
      case 'handover_requested':
        return `${actor} requested handover for ${title}.`;
      case 'handover_line_checked':
        return `${actor} checked a line of ${title} for handover.`;
      case 'handover_withdrawn':
        return `${actor} withdrew the handover request for ${title}.`;
      case 'handover_returned':
        return `${actor} added a snag, so ${title} is back in progress.`;
      case 'project_closed':
        return `${actor} accepted handover. ${title} is closed.`;
    }
  })();
  return `${line} ${tail}`.slice(0, 4_000);
}

// ---------------------------------------------------------------------------------------------
// Staff read-only view (ADM-PR-01, PR1.4, D-PR1-24, D-PR1-52 to D-PR1-58)
// ---------------------------------------------------------------------------------------------

/** One person on the project as staff see it: the account id and the name, nothing private. */
export const AdminProjectPerson = z
  .object({
    user_id: id,
    display_name: z.string().max(PROJECT_NAME_MAX),
    is_former_member: z.boolean(),
  })
  .strict();
export type AdminProjectPerson = z.infer<typeof AdminProjectPerson>;

/**
 * One history row. `fields` names what a `project_updated` row changed (`created`, `title`, `board`,
 * `design`); empty for every other kind. No free text: reasons are read on the estimate or the header.
 */
export const AdminProjectEvent = z
  .object({
    id,
    kind: ProjectEventKind,
    /** Null for a row the system wrote (the deletion job's cancel). */
    actor: z
      .object({
        user_id: id,
        side: ProjectSide,
        display_name: z.string().max(PROJECT_NAME_MAX),
      })
      .strict()
      .nullable(),
    version: z.number().int().min(1).nullable(),
    fields: z.array(z.string().max(20)).max(8),
    cancel_code: ProjectCancelCode.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type AdminProjectEvent = z.infer<typeof AdminProjectEvent>;

export const ADMIN_PROJECT_EVENTS_MAX = 500;

/**
 * `GET /admin/projects/{id}`: the header, every version that left the professional (sent and after, oldest
 * first; the working draft stays the professional's, D-PR1-54) and the history, oldest first. Read only.
 */
export const AdminProjectRecord = z
  .object({
    id,
    conversation_id: id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    homeowner: AdminProjectPerson,
    professional: AdminProjectPerson.extend({
      professional_id: id,
      /** The business name snapshot taken at the first send; null before it (D-PR1-15). */
      name_snapshot: z.string().max(PROJECT_NAME_MAX).nullable(),
    }).strict(),
    design: ProjectDesignLink.nullable(),
    board_id: id.nullable(),
    accepted_estimate_version: z.number().int().min(1).nullable(),
    accepted_at: isoInstant.nullable(),
    closed_at: isoInstant.nullable(),
    cancelled_at: isoInstant.nullable(),
    cancel_code: ProjectCancelCode.nullable(),
    cancel_reason: z.string().max(REASON_MAX).nullable(),
    frozen: z.boolean(),
    has_draft: z.boolean(),
    estimates: z.array(Estimate).max(999),
    /** W4.04: the agreed timeline with its date history, read only (no photos for staff). */
    milestones: z
      .array(Milestone.extend({ date_changes: z.array(MilestoneDateChange).max(500) }).strict())
      .max(2000),
    /** W4.01: every snag and issue with its status history, read only (photo counts, no photos). */
    issues: z
      .array(ProjectIssue.extend({ history: z.array(IssueStatusChange).max(500) }).strict())
      .max(2000),
    /**
     * W4.02: the handover line checks with results and notes, the outstanding count and the latest
     * pack's status, read only; null when handover was never requested.
     */
    handover: z
      .object({
        requested_at: isoInstant,
        lines: z.array(HandoverLine).max(ESTIMATE_LINES_MAX),
        outstanding_count: z.number().int().min(0),
        latest_export_status: ProjectExportStatus.nullable(),
      })
      .strict()
      .nullable(),
    /**
     * W4.03: the closure list, read only (staff never close or reopen, D-PR-18); null when handover was
     * never requested. `approved_at` is the homeowner's acceptance once closed.
     */
    closure: z
      .object({
        ready: z.boolean(),
        missing_count: z.number().int().min(0),
        not_done_count: z.number().int().min(0),
        items: z.array(ClosureItem).max(5_000),
        approved_at: isoInstant.nullable(),
      })
      .strict()
      .nullable(),
    events: z.array(AdminProjectEvent).max(ADMIN_PROJECT_EVENTS_MAX),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type AdminProjectRecord = z.infer<typeof AdminProjectRecord>;

/** `GET /admin/projects?conversation_id=`: reach the view from a conversation shown in the console. */
export const AdminProjectListQuery = z.object({ conversation_id: id }).strict();
export type AdminProjectListQuery = z.infer<typeof AdminProjectListQuery>;

export const AdminProjectListItem = z
  .object({
    id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type AdminProjectListItem = z.infer<typeof AdminProjectListItem>;

/** Newest first. A conversation holds at most one open project, so the list stays short. */
export const AdminProjectList = z.object({ data: z.array(AdminProjectListItem).max(100) }).strict();
export type AdminProjectList = z.infer<typeof AdminProjectList>;

// ---------------------------------------------------------------------------------------------
// W0.03: the jobs on a home project (`GET /home-projects/{id}/jobs`), for its members
// ---------------------------------------------------------------------------------------------

export const HomeProjectJob = z
  .object({
    id,
    title: z.string().max(PROJECT_TITLE_MAX),
    status: ProjectStatus,
    /** The business name snapshot taken at the first send; null before it. */
    professional_name: z.string().max(PROJECT_NAME_MAX).nullable(),
    accepted_estimate_version: z.number().int().min(1).nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type HomeProjectJob = z.infer<typeof HomeProjectJob>;

export const HomeProjectJobList = z.object({ data: z.array(HomeProjectJob) }).strict();
export type HomeProjectJobList = z.infer<typeof HomeProjectJobList>;

/** W0.03 (seed 096): the job backfill's mode, as the worker reads it. */
export const ProjectJobBackfillSetting = z
  .object({ mode: z.enum(['off', 'dry_run', 'live']) })
  .strict();
export type ProjectJobBackfillSetting = z.infer<typeof ProjectJobBackfillSetting>;

// ---------------------------------------------------------------------------------------------
// W0.03 console: jobs awaiting a home project, the staff link, and the spine integrity report
// ---------------------------------------------------------------------------------------------

/** A job with no home project and a live homeowner: ambiguous (two or more candidates) or none. */
export const AdminJobHomeLink = z
  .object({
    job_id: id,
    title: z.string().max(PROJECT_TITLE_MAX),
    conversation_id: id,
    state: z.enum(['ambiguous', 'unlinked']),
    /** The homeowner's live projects that hold something shared in the job's conversation. */
    candidates: z.array(z.object({ id, name: z.string().max(120) }).strict()),
    /** Every live project of the homeowner, for a manual link when there is no candidate. */
    homeowner_projects: z.array(z.object({ id, name: z.string().max(120) }).strict()),
    created_at: isoInstant,
  })
  .strict();
export type AdminJobHomeLink = z.infer<typeof AdminJobHomeLink>;

export const AdminJobHomeLinkList = z.object({ data: z.array(AdminJobHomeLink).max(100) }).strict();
export type AdminJobHomeLinkList = z.infer<typeof AdminJobHomeLinkList>;

/** `POST /admin/projects/{id}/home-project`: staff link one waiting job to one of its homeowner's projects. */
export const AdminJobHomeLinkBody = z.object({ home_project_id: id }).strict();
export type AdminJobHomeLinkBody = z.infer<typeof AdminJobHomeLinkBody>;

const count = z.number().int().min(0);
export const SpineIntegrity = z
  .object({
    jobs: z
      .object({
        total: count,
        linked: count,
        erased: count,
        ambiguous: count,
        unlinked: count,
        unexplained: count,
      })
      .strict(),
    canvases_without_project: count,
    canvases_without_project_since: count.nullable(),
    plans_without_project: count,
    pinned_without_version: count,
    /** W0.04: approvals whose subject had no home project when they were made. */
    approvals_without_project: count,
  })
  .strict();
export type SpineIntegrity = z.infer<typeof SpineIntegrity>;

// ---------------------------------------------------------------------------------------------
// Scenario 2 W3.06: fill from plan
// ---------------------------------------------------------------------------------------------

/** `POST /projects/{id}/estimates/draft/fill-from-plan`. */
export const FillFromPlan = z
  .object({
    /** A plan of the job's home project; the newest one when absent. */
    plan_id: id.optional(),
    plan_version: z.number().int().min(1).optional(),
    rate_card_id: id.optional(),
    /** The card's low or high rate; without a band every rate stays 0 (unpriced). */
    band: z.enum(['low', 'high']).optional(),
  })
  .strict();
export type FillFromPlan = z.infer<typeof FillFromPlan>;

export const FillFromPlanSkip = z
  .object({
    boq_line_id: z.string(),
    item: z.string(),
    reason: z.enum(['zero_quantity', 'unit', 'already_filled']),
  })
  .strict();
export type FillFromPlanSkip = z.infer<typeof FillFromPlanSkip>;

export const FillFromPlanResult = z
  .object({
    estimate: Estimate,
    plan_id: id,
    plan_version: z.number().int().min(1),
    added: z.number().int().min(0),
    skipped: z.array(FillFromPlanSkip),
  })
  .strict();
export type FillFromPlanResult = z.infer<typeof FillFromPlanResult>;

// ---------------------------------------------------------------------------------------------
// Scenario 2 W3.07: estimate staleness
// ---------------------------------------------------------------------------------------------

export const StaleLine = z
  .object({
    line_key: id.nullable(),
    boq_line_id: z.string(),
    label: z.string(),
    room: z.string().nullable(),
    old_quantity: z.number().nullable(),
    new_quantity: z.number().nullable(),
    unit: z.string(),
  })
  .strict();
export type StaleLine = z.infer<typeof StaleLine>;

export const StaleSpec = z
  .object({
    line_key: id,
    boq_line_id: z.string(),
    label: z.string(),
    old_code: z.string().nullable(),
    new_code: z.string().nullable(),
  })
  .strict();
export type StaleSpec = z.infer<typeof StaleSpec>;

/** `GET /projects/{id}/estimates/{v}/staleness`: computed on every read, never stored. */
export const EstimateStaleness = z
  .object({
    stale: z.boolean(),
    /** Null when current; `plan_changed`; `plan_unavailable` (the plan or its version is gone). */
    reason: z.enum(['plan_changed', 'plan_unavailable']).nullable(),
    plan_id: id.nullable(),
    from_plan_version: z.number().int().nullable(),
    to_plan_version: z.number().int().nullable(),
    changed: z.array(StaleLine),
    removed: z.array(StaleLine),
    added: z.array(StaleLine),
    spec_changed: z.array(StaleSpec),
  })
  .strict();
export type EstimateStaleness = z.infer<typeof EstimateStaleness>;
