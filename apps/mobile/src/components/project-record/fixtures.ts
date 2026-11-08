import type {
  Estimate,
  EstimateLine,
  EstimateSummary,
  Project,
  ProjectSummary,
} from '@tatva/contracts';
import { computeTotals, estimateLineAmount } from '@tatva/contracts';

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
