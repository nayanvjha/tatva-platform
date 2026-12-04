import { describe, expect, it } from 'vitest';
import { EXTRA_MESSAGE_KINDS, Message, MessageKind } from './conversations';
import { ERROR_STATUS } from './errors';
import { QuotationUnit } from './pro-tools';
import {
  AcceptEstimateBody,
  CreateProjectBody,
  GstRatePercent,
  LineQuantity,
  computeTotals,
  diffEstimates,
  estimateLineAmount,
  EstimateDraftBody,
  type EstimateLine,
  EstimateLineInput,
  LineSource,
  ProjectEventCardPayload,
  ProjectEventKind,
  projectEventFallbackText,
  NudgeProjectBody,
  PatchIssueBody,
  RaiseIssueBody,
  ReopenIssueBody,
} from './project-record';

const KEY_A = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a61';
const KEY_B = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a62';
const KEY_C = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a63';
const ID = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a6b';

function line(over: Partial<EstimateLine> = {}): EstimateLine {
  const base = {
    line_no: 1,
    line_key: KEY_A,
    room: 'Kitchen',
    kind: 'item' as const,
    label: 'Base cabinet',
    quantity: 2,
    unit: 'nos' as const,
    rate_paise: 1_250_000,
    spec: { width_mm: 600, height_mm: 720 },
    source: null,
    ...over,
  };
  return { ...base, amount_paise: estimateLineAmount(base), ...over };
}

describe('line amounts (D-PR1-07)', () => {
  it('rounds quantity x rate exactly as PostgreSQL round(numeric) does', () => {
    // 1.15 x 10 is 11.4999... in floating point; the database says 12 (halves round away from zero).
    expect(estimateLineAmount({ quantity: 1.15, rate_paise: 10 })).toBe(12);
    expect(estimateLineAmount({ quantity: 0.05, rate_paise: 10 })).toBe(1);
    expect(estimateLineAmount({ quantity: 0.04, rate_paise: 10 })).toBe(0);
    expect(estimateLineAmount({ quantity: 2.5, rate_paise: 1 })).toBe(3);
    expect(estimateLineAmount({ quantity: 120.75, rate_paise: 8_550 })).toBe(1_032_413);
  });

  it('stays exact at the largest quantity and rate', () => {
    expect(estimateLineAmount({ quantity: 1_000_000, rate_paise: 10_000_000_000 })).toBe(
      10_000_000_000_000_000,
    );
    expect(estimateLineAmount({ quantity: 999_999.99, rate_paise: 3 })).toBe(3_000_000);
  });
});

describe('computeTotals (D-PR1-08)', () => {
  const lines = [
    { quantity: 2, rate_paise: 1_250_000 },
    { quantity: 1.5, rate_paise: 333 },
  ];

  it('sums the lines with no GST until a mode and a rate are both set', () => {
    expect(computeTotals(lines, { gst_mode: null, gst_rate_percent: null })).toEqual({
      subtotal_paise: 2_500_500,
      gst_paise: null,
      total_paise: 2_500_500,
    });
    expect(computeTotals(lines, { gst_mode: 'exclusive', gst_rate_percent: null }).gst_paise).toBe(
      null,
    );
    expect(computeTotals([], { gst_mode: null, gst_rate_percent: null })).toEqual({
      subtotal_paise: 0,
      gst_paise: null,
      total_paise: 0,
    });
  });

  it('adds GST on top when prices exclude it', () => {
    expect(computeTotals(lines, { gst_mode: 'exclusive', gst_rate_percent: 18 })).toEqual({
      subtotal_paise: 2_500_500,
      gst_paise: 450_090,
      total_paise: 2_950_590,
    });
  });

  it('shows the GST inside the total when prices include it', () => {
    expect(computeTotals(lines, { gst_mode: 'inclusive', gst_rate_percent: 18 })).toEqual({
      subtotal_paise: 2_500_500,
      gst_paise: 381_432,
      total_paise: 2_500_500,
    });
  });

  it('handles a two-decimal rate without floating error', () => {
    // 1000 x 12.35% = 123.5, rounds to 124.
    expect(
      computeTotals([{ quantity: 1, rate_paise: 1_000 }], {
        gst_mode: 'exclusive',
        gst_rate_percent: 12.35,
      }).gst_paise,
    ).toBe(124);
  });
});

describe('diffEstimates (matched on line_key)', () => {
  const v1 = {
    version: 1,
    total_paise: 3_000_000,
    lines: [
      line(),
      line({ line_no: 2, line_key: KEY_B, label: 'Tall unit', quantity: 1, rate_paise: 500_000 }),
    ],
  };

  it('finds added, removed and changed lines with the fields that changed', () => {
    const v2 = {
      version: 2,
      total_paise: 3_200_000,
      lines: [
        // Same line moved to position 2, quantity and spec changed (spec keys in another order).
        line({ line_no: 2, quantity: 3, spec: { height_mm: 720, width_mm: 900 } }),
        line({ line_no: 1, line_key: KEY_C, label: 'Loft', quantity: 1, rate_paise: 200_000 }),
      ],
    };
    const d = diffEstimates(v1, v2);
    expect(d.from_version).toBe(1);
    expect(d.to_version).toBe(2);
    expect(d.added.map((l) => l.line_key)).toEqual([KEY_C]);
    expect(d.removed.map((l) => l.line_key)).toEqual([KEY_B]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]!.line_key).toBe(KEY_A);
    expect(d.changed[0]!.fields).toEqual(['quantity', 'amount_paise', 'spec']);
    expect(d.old_total_paise).toBe(3_000_000);
    expect(d.new_total_paise).toBe(3_200_000);
  });

  it('ignores line order and spec key order', () => {
    const reordered = {
      version: 2,
      total_paise: v1.total_paise,
      lines: [
        { ...v1.lines[1]!, line_no: 1 },
        { ...v1.lines[0]!, line_no: 2, spec: { height_mm: 720, width_mm: 600 } },
      ],
    };
    const d = diffEstimates(v1, reordered);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.changed).toEqual([]);
  });

  it('treats a renamed line with the same key as changed, not removed and added', () => {
    const v2 = {
      ...v1,
      version: 2,
      lines: [line({ label: 'Base cabinet, 3 drawers' }), v1.lines[1]!],
    };
    const d = diffEstimates(v1, v2);
    expect(d.changed.map((c) => c.fields)).toEqual([['label']]);
    expect(d.added).toEqual([]);
  });
});

describe('shapes', () => {
  it('uses the TB-11 quotation units and the two-decimal quantity rule', () => {
    const input = {
      room: null,
      kind: 'labour',
      label: 'Wall putty',
      quantity: 120.75,
      unit: 'sq_ft',
      rate_paise: 1_800,
      spec: null,
      source: null,
    };
    expect(EstimateLineInput.safeParse(input).success).toBe(true);
    for (const unit of QuotationUnit.options) {
      expect(EstimateLineInput.safeParse({ ...input, unit }).success, unit).toBe(true);
    }
    expect(EstimateLineInput.safeParse({ ...input, unit: 'sqft' }).success).toBe(false);
    expect(EstimateLineInput.safeParse({ ...input, quantity: 1.234 }).success).toBe(false);
    expect(EstimateLineInput.safeParse({ ...input, quantity: 0 }).success).toBe(false);
    expect(EstimateLineInput.safeParse({ ...input, rate_paise: 1.5 }).success).toBe(false);
  });

  it('accepts a design or a quotation source and nothing else', () => {
    expect(
      LineSource.safeParse({
        kind: 'design',
        design_project_id: ID,
        version: 3,
        scene_object_id: 'obj-1',
        catalog_id: null,
      }).success,
    ).toBe(true);
    expect(LineSource.safeParse({ kind: 'quotation', document_id: ID }).success).toBe(true);
    expect(LineSource.safeParse({ kind: 'board', board_id: ID }).success).toBe(false);
  });

  it('needs a GST mode when a rate is set, and caps the draft at 300 lines', () => {
    const body = { lines: [], payment_terms: '', gst_mode: null, gst_rate_percent: null };
    expect(EstimateDraftBody.safeParse(body).success).toBe(true);
    expect(EstimateDraftBody.safeParse({ ...body, gst_rate_percent: 18 }).success).toBe(false);
    expect(
      EstimateDraftBody.safeParse({ ...body, gst_mode: 'exclusive', gst_rate_percent: 28.5 })
        .success,
    ).toBe(false);
    const one = {
      room: null,
      kind: 'item',
      label: 'x',
      quantity: 1,
      unit: 'nos',
      rate_paise: 0,
      spec: null,
      source: null,
    };
    expect(
      EstimateDraftBody.safeParse({ ...body, lines: Array.from({ length: 301 }, () => one) })
        .success,
    ).toBe(false);
  });

  it('carries the version and the total on accept', () => {
    expect(AcceptEstimateBody.safeParse({ version: 2, total_paise: 100 }).success).toBe(true);
    expect(AcceptEstimateBody.safeParse({ version: 2 }).success).toBe(false);
  });
});

describe('the card and the message kind (D-PR1-05)', () => {
  const card = {
    type: 'project_event',
    event_id: ID,
    project_id: ID,
    kind: 'estimate_sent',
    title: 'Kitchen and living room',
    version: 1,
    total_paise: 2_950_590,
    professional_name: 'Ankit Interiors',
  };

  it('adds project_event as an extra kind drawn only by clients that list it', () => {
    expect(MessageKind.options).toContain('project_event');
    expect(EXTRA_MESSAGE_KINDS).toEqual(['brief', 'document', 'project_event', 'plan']);
    expect(ProjectEventCardPayload.safeParse(card).success).toBe(true);
    const message = {
      id: ID,
      kind: 'project_event',
      sender: 'counterpart',
      body: null,
      call_link: null,
      system_event: null,
      attachments: [],
      hidden: false,
      hidden_state: null,
      reported_by_me: false,
      client_msg_id: null,
      created_at: '2026-11-07T10:00:00.000Z',
      project_event: card,
    };
    expect(Message.safeParse(message).success).toBe(true);
    // Absent on every other kind, so strict parsers of older shapes keep working.
    const { project_event: _omit, ...plain } = message;
    expect(Message.safeParse({ ...plain, kind: 'text', body: 'Hello' }).success).toBe(true);
  });

  it('writes a fallback line for every event kind with no money words', () => {
    for (const kind of ProjectEventKind.options) {
      const text = projectEventFallbackText(kind, { actor: 'Ankit', title: 'Kitchen' });
      expect(text, kind).toMatch(/Update Tatva to open it\.$/);
      expect(text, kind).not.toMatch(/escrow|protected|guarantee|secure|paid|due/i);
      expect(text, kind).not.toMatch(/—/);
    }
    expect(projectEventFallbackText('estimate_sent', { actor: 'Ankit', title: 'Kitchen' })).toBe(
      'Ankit sent an estimate for Kitchen. Update Tatva to open it.',
    );
  });
});

describe('error codes (D-PR1-11)', () => {
  it('adds PROJECT_STATE and ESTIMATE_STALE at 409', () => {
    expect(ERROR_STATUS.PROJECT_STATE).toBe(409);
    expect(ERROR_STATUS.ESTIMATE_STALE).toBe(409);
  });
});

describe('PR1.2 contract additions', () => {
  it('accepts every two-decimal quantity, including ones floating point cannot hold exactly', () => {
    for (const q of [1.15, 0.29, 4.35, 1.01, 999_999.99, 0.01])
      expect(LineQuantity.safeParse(q).success, String(q)).toBe(true);
    for (const q of [1.155, 0.001, 0]) expect(LineQuantity.safeParse(q).success).toBe(false);
    expect(GstRatePercent.safeParse(12.35).success).toBe(true);
    expect(GstRatePercent.safeParse(12.345).success).toBe(false);
  });

  it('adds ESTIMATE_INCOMPLETE at 422, board_id on create and reason on the card', () => {
    expect(ERROR_STATUS.ESTIMATE_INCOMPLETE).toBe(422);
    expect(CreateProjectBody.parse({ title: 'Kitchen' })).toEqual({ title: 'Kitchen' });
    expect(CreateProjectBody.safeParse({ title: 'K', board_id: 'x' }).success).toBe(false);
    const card = {
      type: 'project_event',
      event_id: '00000000-0000-4000-8000-000000000001',
      project_id: '00000000-0000-4000-8000-000000000002',
      kind: 'project_cancelled',
      title: 'Kitchen',
      professional_name: 'Ankit Sharma',
    };
    expect(ProjectEventCardPayload.safeParse(card).success).toBe(true);
    expect(
      ProjectEventCardPayload.safeParse({
        ...card,
        reason: 'Waiting till March',
        cancel_code: 'by_homeowner',
      }).success,
    ).toBe(true);
  });
});

describe('W4.01 snag list schemas', () => {
  const base = {
    kind: 'snag',
    title: 'Shutter hinge loose',
    severity: 'major',
    owner: 'professional',
    due_date: '2026-12-20',
    file_ids: ['11111111-1111-4111-8111-111111111111'],
  };

  it('accepts a snag with a photo and refuses one without', () => {
    expect(RaiseIssueBody.safeParse(base).success).toBe(true);
    expect(RaiseIssueBody.safeParse({ ...base, file_ids: [] }).success).toBe(false);
    expect(RaiseIssueBody.safeParse({ ...base, kind: 'issue', file_ids: [] }).success).toBe(true);
  });

  it('refuses an unknown severity, a long title and more than six photos', () => {
    expect(RaiseIssueBody.safeParse({ ...base, severity: 'huge' }).success).toBe(false);
    expect(RaiseIssueBody.safeParse({ ...base, title: 'x'.repeat(121) }).success).toBe(false);
    const seven = Array.from({ length: 7 }, () => '11111111-1111-4111-8111-111111111111');
    expect(RaiseIssueBody.safeParse({ ...base, file_ids: seven }).success).toBe(false);
  });

  it('needs the whole room pin, and a room or a typed location, not both', () => {
    const room = {
      plan_id: '22222222-2222-4222-8222-222222222222',
      plan_version: 3,
      plan_room_id: 'room-1',
    };
    expect(RaiseIssueBody.safeParse({ ...base, ...room }).success).toBe(true);
    expect(RaiseIssueBody.safeParse({ ...base, plan_room_id: 'room-1' }).success).toBe(false);
    expect(
      RaiseIssueBody.safeParse({ ...base, ...room, location_note: 'Near the window' }).success,
    ).toBe(false);
  });

  it('needs a reason of 5 to 280 characters to reopen, and something to patch', () => {
    expect(ReopenIssueBody.safeParse({ reason: 'Still loose' }).success).toBe(true);
    expect(ReopenIssueBody.safeParse({ reason: 'No' }).success).toBe(false);
    expect(PatchIssueBody.safeParse({}).success).toBe(false);
  });

  it('names one nudge target at most', () => {
    expect(
      NudgeProjectBody.safeParse({
        milestone_id: '11111111-1111-4111-8111-111111111111',
        issue_id: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(false);
  });

  it('has a fallback line for every issue kind', () => {
    for (const k of ['issue_raised', 'issue_fixed', 'milestone_issue_raised'] as const) {
      expect(projectEventFallbackText(k, { actor: 'Priya', title: 'Kitchen' })).toMatch(/Priya/);
    }
  });
});
