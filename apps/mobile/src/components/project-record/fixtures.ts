import type {
  Estimate,
  EstimateLine,
  EstimateSummary,
  HandoverLine,
  HandoverSummary,
  IssueDetail,
  Milestone,
  MilestoneDetail,
  Project,
  ProjectExport,
  ProjectIssue,
  ProjectSummary,
} from '@tatva/contracts';
import {
  computeTotals,
  estimateLineAmount,
  handoverNoMoneyLine,
  handoverOutstanding,
  handoverRooms,
} from '@tatva/contracts';

/**
 * Sample data for the PR-1 screen tests, after the sheet's made-up values (Ankit Mehra, Priya Sharma,
 * "Kitchen and living room"). Sample values only, not prices.
 */

export const PID = '00000000-0000-4000-8000-0000000000a1';
export const CONV = '00000000-0000-4000-8000-0000000000c1';
export const DESIGN = '00000000-0000-4000-8000-0000000000d1';
export const BOARD = '00000000-0000-4000-8000-0000000000e1';
export const QUOTE = '00000000-0000-4000-8000-0000000000f1';
export const AT = '2026-11-06T10:40:00.000Z';
export const LATER = '2026-11-07T05:32:00.000Z';
export const NINTH = '2026-11-09T13:00:00.000Z';

const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type Raw = Omit<EstimateLine, 'line_no' | 'amount_paise'>;
const raw = (n: number, l: Partial<Raw> & Pick<Raw, 'label'>): Raw => ({
  line_key: key(n),
  room: 'Kitchen',
  kind: 'item',
  quantity: 1,
  unit: 'nos',
  rate_paise: 100_000,
  spec: null,
  source: null,
  ...l,
});

export function numbered(lines: Raw[]): EstimateLine[] {
  return lines.map((l, i) => ({ ...l, line_no: i + 1, amount_paise: estimateLineAmount(l) }));
}

export const V1_LINES = numbered([
  raw(1, {
    label: 'Base cabinet, BWP ply with laminate',
    quantity: 12,
    unit: 'running_ft',
    rate_paise: 240_000,
    spec: { width_mm: 600, depth_mm: 560, height_mm: 850, finish: 'Laminate, matte walnut' },
  }),
  raw(2, {
    label: 'Wall cabinet with lift-up shutters',
    quantity: 10,
    unit: 'running_ft',
    rate_paise: 190_000,
  }),
  raw(3, { label: 'Quartz counter top', quantity: 26, unit: 'sq_ft', rate_paise: 45_000 }),
  raw(4, { room: 'Living room', label: 'TV unit with back panel', rate_paise: 1_850_000 }),
  raw(5, {
    room: 'Living room',
    label: 'False ceiling, gypsum with cove',
    quantity: 180,
    unit: 'sq_ft',
    rate_paise: 9_500,
  }),
  raw(6, { room: null, label: 'Installation labour', unit: 'lot', rate_paise: 1_200_000 }),
]);

export function estimate(over: Partial<Estimate> = {}): Estimate {
  const lines = over.lines ?? V1_LINES;
  const gst = {
    gst_mode: over.gst_mode === undefined ? ('exclusive' as const) : over.gst_mode,
    gst_rate_percent: over.gst_rate_percent === undefined ? 18 : over.gst_rate_percent,
  };
  return {
    version: 1,
    status: 'sent',
    payment_terms: '40% when work starts, 40% when cabinets are installed, 20% at handover.',
    change_reason: null,
    ...gst,
    ...computeTotals(lines, gst),
    sent_at: AT,
    decided_at: null,
    created_at: AT,
    updated_at: AT,
    ...over,
    lines,
    milestones: over.milestones ?? [],
  };
}

export function summaryOf(e: Estimate): EstimateSummary {
  return {
    version: e.version,
    status: e.status,
    total_paise: e.total_paise,
    line_count: e.lines.length,
    sent_at: e.sent_at,
    decided_at: e.decided_at,
  };
}

export function project(over: Partial<Project> = {}): Project {
  return {
    id: PID,
    conversation_id: CONV,
    title: 'Kitchen and living room',
    status: 'proposed',
    my_side: 'homeowner',
    professional_name: 'Ankit Mehra',
    homeowner: { display_name: 'Priya Sharma', is_former_member: false },
    design: null,
    board_id: null,
    accepted_estimate_version: null,
    accepted_at: null,
    closed_at: null,
    cancelled_at: null,
    cancel_code: null,
    cancel_reason: null,
    current_estimate: summaryOf(estimate()),
    needs_me: ['review_estimate'],
    frozen: false,
    created_at: AT,
    updated_at: AT,
    ...over,
  };
}

export function summary(over: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: PID,
    conversation_id: CONV,
    title: 'Kitchen and living room',
    status: 'proposed',
    my_side: 'homeowner',
    counterpart_name: 'Ankit Mehra',
    current_version: 1,
    current_total_paise: 12_637_800,
    needs_me: ['review_estimate'],
    updated_at: AT,
    ...over,
  };
}

// W4.04 agreed milestones.
export const M1 = '00000000-0000-4000-8000-00000000b001';
export const M2 = '00000000-0000-4000-8000-00000000b002';
export const K1 = '00000000-0000-4000-8000-00000000c001';
export const K2 = '00000000-0000-4000-8000-00000000c002';

export function milestone(over: Partial<Milestone> = {}): Milestone {
  return {
    id: M1,
    milestone_key: K1,
    seq: 1,
    title: 'Kitchen cabinets installed',
    agreed_condition: 'All shutters aligned and handles fitted',
    agreed_amount_paise: 4_000_000,
    planned_date: '2026-12-12',
    due_date: '2026-12-12',
    status: 'planned',
    note: null,
    estimate_version: 1,
    started_at: null,
    submitted_at: null,
    confirmed_at: null,
    slip: { moves: 0, days: 0 },
    evidence_count: 0,
    ...over,
  };
}

export function milestoneDetail(over: Partial<MilestoneDetail> = {}): MilestoneDetail {
  return { ...milestone(over), date_changes: [], evidence: [], ...over };
}

// W4.01 snag list.
export const I1 = '00000000-0000-4000-8000-00000000a501';
export const I2 = '00000000-0000-4000-8000-00000000a502';
export const PLAN = '00000000-0000-4000-8000-00000000a5f1';
export const KITCHEN = {
  plan_id: PLAN,
  plan_version: 2,
  plan_room_id: 'room-kitchen',
  name: 'Kitchen',
};

export function issue(over: Partial<ProjectIssue> = {}): ProjectIssue {
  return {
    id: I1,
    kind: 'snag',
    title: 'Shutter hinge loose',
    detail: 'The left shutter of the sink cabinet drops when opened.',
    severity: 'major',
    status: 'open',
    owner: 'professional',
    raised_by: 'homeowner',
    fixed_by: null,
    due_date: '2030-01-10',
    overdue: false,
    days_overdue: 0,
    milestone_id: null,
    room: KITCHEN,
    location_note: null,
    resolution_note: null,
    reopen_count: 0,
    report_photo_count: 2,
    fix_photo_count: 0,
    started_at: null,
    fixed_at: null,
    accepted_at: null,
    created_at: AT,
    updated_at: AT,
    ...over,
  };
}

export function issueDetail(over: Partial<IssueDetail> = {}): IssueDetail {
  return { ...issue(over), photos: [], history: [], ...over };
}

// W4.02 structured handover.
export const L1 = '00000000-0000-4000-8000-00000000b601';
export const L2 = '00000000-0000-4000-8000-00000000b602';
export const L3 = '00000000-0000-4000-8000-00000000b603';
export const EXP = '00000000-0000-4000-8000-00000000b6e1';

export function handoverLine(over: Partial<HandoverLine> = {}): HandoverLine {
  return {
    line_key: L1,
    line_no: 1,
    room: 'Kitchen',
    label: 'Base cabinets',
    quantity: 12,
    unit: 'running_ft',
    amount_paise: 1_000_000,
    estimate_version: 3,
    result: null,
    note: null,
    checked_at: null,
    changed_in_version: null,
    ...over,
  };
}

export function projectExport(over: Partial<ProjectExport> = {}): ProjectExport {
  return {
    id: EXP,
    project_id: PID,
    status: 'queued',
    stage: 'queued',
    progress_done: 0,
    progress_total: 0,
    page_count: null,
    byte_size: null,
    file_id: null,
    content_hash: null,
    error_code: null,
    file_name: 'Kitchen and living room, handover pack.pdf',
    url: null,
    url_expires_at: null,
    mine: true,
    created_at: LATER,
    updated_at: LATER,
    ...over,
  };
}

/** A handover summary whose counts and outstanding items follow the lines, issues and milestones. */
export function handoverSummary(
  over: Partial<HandoverSummary> & { lines?: HandoverLine[] } = {},
): HandoverSummary {
  const { lines = [], ...rest } = over;
  const issues = rest.issues ?? [];
  const milestones = rest.milestones ?? [];
  const outstanding = handoverOutstanding({ lines, issues, milestones });
  return {
    project_id: PID,
    status: 'handover',
    title: 'Kitchen and living room',
    professional_name: 'Ankit Mehra',
    homeowner_name: 'Priya Sharma',
    requested_at: NINTH,
    handover_note: null,
    accepted_estimate_version: 3,
    rooms: handoverRooms(lines),
    line_count: lines.length,
    checked_count: lines.filter((l) => l.result !== null).length,
    outstanding,
    outstanding_count: outstanding.length,
    ready: outstanding.length === 0,
    approvals: [],
    documents: [],
    issues,
    milestones,
    latest_export: null,
    no_money_line: handoverNoMoneyLine('Ankit Mehra'),
    ...rest,
  };
}
