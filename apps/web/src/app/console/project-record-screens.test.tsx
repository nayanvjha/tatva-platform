import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AdminProjectRecord,
  computeTotals,
  estimateLineAmount,
  type Estimate,
  type EstimateLine,
} from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/projects/x',
  useSearchParams: () => new URLSearchParams(),
}));

const { ToastProvider } = await import('@/components/ui/Toast');
const { ProjectRecordView, EstimateVersion } =
  await import('./(app)/projects/[id]/ProjectRecordView');
const { ConversationProjectLinks } = await import('@/components/admin/ConversationProjects');
const { OverdueIssuesView } = await import('./(app)/projects/overdue-issues/OverdueIssuesView');
const { ADMIN_NAV } = await import('@/components/admin/nav');
const model = await import('@/lib/project-record-admin');

/**
 * ADM-PR-01, the staff read-only project view (PR1.4, D-PR1-52 to D-PR1-58). Renders every version and the
 * history from a real contract shape, proves there is no edit control, and scans the copy for the words
 * the project record may never use (33-PROJECT-RECORD/02 section 3) and for em dashes.
 */

const html = (ui: ReactElement) =>
  renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function line(n: number, over: Partial<EstimateLine> = {}): EstimateLine {
  const base = {
    line_no: n,
    line_key: id(100 + n),
    room: 'Kitchen',
    kind: 'item' as const,
    label: `Base cabinets ${n}`,
    quantity: 2,
    unit: 'running_ft' as const,
    rate_paise: 50_000,
    spec: { width_mm: 600, depth_mm: 560, height_mm: 850, finish: 'Matte walnut' },
    source: null,
    ...over,
  };
  return { ...base, amount_paise: estimateLineAmount(base) };
}

function estimate(
  version: number,
  status: Estimate['status'],
  lines: EstimateLine[],
  over: Partial<Estimate> = {},
): Estimate {
  const gst = { gst_mode: over.gst_mode ?? null, gst_rate_percent: over.gst_rate_percent ?? null };
  return {
    version,
    status,
    payment_terms: 'Half before work starts, half at handover.',
    change_reason: null,
    ...gst,
    ...computeTotals(lines, gst),
    lines,
    milestones: [],
    sent_at: '2026-11-06T05:00:00.000Z',
    decided_at:
      status === 'accepted' || status === 'superseded' ? '2026-11-06T09:00:00.000Z' : null,
    created_at: '2026-11-05T05:00:00.000Z',
    updated_at: '2026-11-06T05:00:00.000Z',
    ...over,
  };
}

const v1 = estimate(1, 'accepted', [line(1)]);
const v2 = estimate(
  2,
  'sent',
  [line(1), line(2, { room: 'Living room', label: 'TV unit', unit: 'nos', quantity: 1 })],
  {
    gst_mode: 'exclusive',
    gst_rate_percent: 18,
    change_reason: 'Added the TV unit you asked for.',
  },
);

const record = AdminProjectRecord.parse({
  id: id(1),
  conversation_id: id(2),
  title: 'Kitchen and living room',
  status: 'active',
  homeowner: { user_id: id(3), display_name: 'Priya Kapoor', is_former_member: false },
  professional: {
    user_id: id(4),
    professional_id: id(5),
    display_name: 'Sharma Woodworks',
    is_former_member: false,
    name_snapshot: 'Sharma Woodworks',
  },
  design: null,
  board_id: null,
  accepted_estimate_version: 1,
  accepted_at: '2026-11-06T09:00:00.000Z',
  closed_at: null,
  cancelled_at: null,
  cancel_code: null,
  cancel_reason: null,
  frozen: false,
  has_draft: true,
  estimates: [v1, v2],
  milestones: [
    {
      id: id(31),
      milestone_key: id(32),
      seq: 1,
      title: 'Kitchen cabinets installed',
      agreed_condition: 'All shutters aligned',
      agreed_amount_paise: 4_000_000,
      planned_date: '2026-12-12',
      due_date: '2027-01-03',
      status: 'submitted',
      note: null,
      estimate_version: 1,
      started_at: '2026-12-01T05:00:00.000Z',
      submitted_at: '2026-12-20T05:00:00.000Z',
      confirmed_at: null,
      slip: { moves: 1, days: 22 },
      evidence_count: 4,
      date_changes: [
        {
          from_date: '2026-12-12',
          to_date: '2027-01-03',
          reason: 'Laminate delivery late',
          created_at: '2026-12-10T05:00:00.000Z',
        },
      ],
    },
    {
      id: id(33),
      milestone_key: id(34),
      seq: 2,
      title: 'Handover',
      agreed_condition: '',
      agreed_amount_paise: null,
      planned_date: '2027-01-20',
      due_date: '2027-01-20',
      status: 'planned',
      note: null,
      estimate_version: 1,
      started_at: null,
      submitted_at: null,
      confirmed_at: null,
      slip: { moves: 0, days: 0 },
      evidence_count: 0,
      date_changes: [],
    },
  ],
  issues: [
    {
      id: id(41),
      kind: 'snag',
      title: 'Shutter hinge loose',
      detail: 'Left shutter drops.',
      severity: 'major',
      status: 'reopened',
      owner: 'professional',
      raised_by: 'homeowner',
      fixed_by: 'professional',
      due_date: '2026-11-28',
      overdue: true,
      days_overdue: 3,
      milestone_id: null,
      room: { plan_id: id(42), plan_version: 2, plan_room_id: 'r1', name: 'Kitchen' },
      location_note: null,
      resolution_note: 'Hinge tightened',
      reopen_count: 1,
      report_photo_count: 2,
      fix_photo_count: 1,
      started_at: '2026-11-20T05:00:00.000Z',
      fixed_at: '2026-11-22T05:00:00.000Z',
      accepted_at: null,
      created_at: '2026-11-19T05:00:00.000Z',
      updated_at: '2026-11-23T05:00:00.000Z',
      history: [
        {
          kind: 'issue_raised',
          from: null,
          to: 'open',
          by: 'homeowner',
          reason: null,
          created_at: '2026-11-19T05:00:00.000Z',
        },
        {
          kind: 'issue_fixed',
          from: 'in_progress',
          to: 'fixed',
          by: 'professional',
          reason: null,
          created_at: '2026-11-22T05:00:00.000Z',
        },
        {
          kind: 'issue_reopened',
          from: 'fixed',
          to: 'reopened',
          by: 'homeowner',
          reason: 'Still loose',
          created_at: '2026-11-23T05:00:00.000Z',
        },
      ],
    },
    {
      id: id(43),
      kind: 'issue',
      title: 'Choose grout colour',
      detail: '',
      severity: 'minor',
      status: 'accepted',
      owner: 'homeowner',
      raised_by: 'professional',
      fixed_by: 'homeowner',
      due_date: '2026-12-20',
      overdue: false,
      days_overdue: 0,
      milestone_id: null,
      room: null,
      location_note: 'Bathroom floor',
      resolution_note: null,
      reopen_count: 0,
      report_photo_count: 0,
      fix_photo_count: 0,
      started_at: null,
      fixed_at: null,
      accepted_at: null,
      created_at: '2026-11-19T06:00:00.000Z',
      updated_at: '2026-11-19T06:00:00.000Z',
      history: [],
    },
  ],
  handover: null,
  closure: null,
  events: [
    {
      id: id(11),
      kind: 'project_updated',
      actor: { user_id: id(4), side: 'professional', display_name: 'Sharma Woodworks' },
      version: null,
      fields: ['created'],
      cancel_code: null,
      created_at: '2026-11-05T05:00:00.000Z',
    },
    {
      id: id(12),
      kind: 'project_proposed',
      actor: { user_id: id(4), side: 'professional', display_name: 'Sharma Woodworks' },
      version: 1,
      fields: [],
      cancel_code: null,
      created_at: '2026-11-06T05:00:00.000Z',
    },
    {
      id: id(13),
      kind: 'estimate_accepted',
      actor: { user_id: id(3), side: 'homeowner', display_name: 'Priya Kapoor' },
      version: 1,
      fields: [],
      cancel_code: null,
      created_at: '2026-11-06T09:00:00.000Z',
    },
    {
      id: id(14),
      kind: 'change_sent',
      actor: { user_id: id(4), side: 'professional', display_name: 'Sharma Woodworks' },
      version: 2,
      fields: [],
      cancel_code: null,
      created_at: '2026-11-07T05:00:00.000Z',
    },
    {
      id: id(15),
      kind: 'project_updated',
      actor: { user_id: id(3), side: 'homeowner', display_name: 'Priya Kapoor' },
      version: null,
      fields: ['design'],
      cancel_code: null,
      created_at: '2026-11-07T06:00:00.000Z',
    },
  ],
  created_at: '2026-11-05T05:00:00.000Z',
  updated_at: '2026-11-07T05:00:00.000Z',
});

const view = (version: number | null) =>
  html(
    <ProjectRecordView
      record={record}
      version={version}
      onVersion={() => undefined}
      reason="Support ticket 2207"
    />,
  );

describe('ADM-PR-01 project view (PR1.4)', () => {
  it('draws the header block with both people linked to their records and the audited notice', () => {
    const out = view(null);
    expect(out).toContain('<h1 class="t-title-1">Kitchen and living room</h1>');
    expect(out).toContain('Active');
    expect(out).toContain(`href="/people/${id(3)}"`);
    expect(out).toContain(`href="/people/${id(4)}"`);
    expect(out).toContain(
      'Opening this project was recorded with your reason: Support ticket 2207.',
    );
    expect(out).toContain('Version 1, ');
    expect(out).toContain(model.PROJECT_ADMIN_COPY.draftWaiting);
    expect(out).toContain('Read only');
  });

  it('offers every version in the picker and opens the newest by default', () => {
    const out = view(null);
    expect(out).toContain('Version 1 · Accepted');
    expect(out).toContain('Version 2 · Sent, waiting for the homeowner');
    expect(out).toContain('data-version="2"');
    expect(out.match(/role="tab"/g)).toHaveLength(2);
  });

  it('renders every version read only: lines, quantities with unit labels, totals, GST, terms, reason', () => {
    const one = view(1);
    expect(one).toContain('data-version="1"');
    expect(one).toContain('Base cabinets 1');
    expect(one).toContain(model.quantityText({ quantity: 2, unit: 'running_ft' }));
    expect(one).toContain('2 running ft');
    expect(one).toContain('600 x 560 x 850 mm. Matte walnut');
    expect(one).toContain('Agreed amount');
    expect(one).toContain(model.inr(v1.total_paise));
    expect(one).not.toContain('GST');

    const two = view(2);
    expect(two).toContain('data-version="2"');
    expect(two).toContain('TV unit');
    expect(two).toContain(model.quantityText({ quantity: 1, unit: 'nos' }));
    expect(two).toContain('Estimate total');
    expect(two).toContain('GST 18%, added to the prices');
    expect(two).toContain(model.inr(v2.gst_paise!));
    expect(two).toContain(model.inr(v2.total_paise));
    expect(two).toContain('Reason for the change');
    expect(two).toContain('Added the TV unit you asked for.');
    expect(two).toContain('Half before work starts, half at handover.');
    expect(two).not.toContain('stored totals differ');
  });

  it('draws the history with time and actor, oldest first', () => {
    const out = view(null);
    const lines = [
      'Sharma Woodworks (professional): Started the project',
      'Sharma Woodworks (professional): Sent the estimate, version 1',
      'Priya Kapoor (homeowner): Accepted the estimate, version 1',
      'Sharma Woodworks (professional): Sent a change to the estimate, version 2',
      'Priya Kapoor (homeowner): Changed the linked design',
    ];
    let at = 0;
    for (const l of lines) {
      const i = out.indexOf(l);
      expect(i, l).toBeGreaterThan(at);
      at = i;
    }
    expect(out).toContain('7 Nov 2026');
  });

  it('has no edit control: no form, input or button with an edit verb', () => {
    for (const v of [1, 2]) {
      const out = view(v);
      expect(out).not.toMatch(/<(form|input|textarea|select)\b/);
      const buttons = [...out.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) =>
        m[1]!.replace(/<[^>]+>/g, ''),
      );
      expect(buttons).toHaveLength(2);
      for (const b of buttons) {
        expect(b).toMatch(/^Version \d/);
        expect(b).not.toMatch(
          /\b(edit|change|save|delete|remove|cancel|accept|decline|send|update|approve|withdraw)\b/i,
        );
      }
    }
  });

  it('draws the agreed milestones read only: dates in words, status, slip, date history, no photos', () => {
    const out = view(null);
    const at = out.indexOf('data-section="milestones"');
    expect(at).toBeGreaterThan(0);
    const part = out.slice(at);
    expect(part).toContain('Kitchen cabinets installed');
    expect(part).toContain('12 December 2026');
    expect(part).toContain('3 January 2027');
    expect(part).toContain('Submitted, waiting for the homeowner');
    expect(part).toContain('Moved 1 time, 22 days later in all');
    expect(part).toContain('Not moved');
    expect(part).toContain(model.inr(4_000_000));
    expect(part).toContain('Moved from 12 December 2026 to 3 January 2027: Laminate delivery late');
    expect(part).not.toMatch(/<img\b/);
    expect(part).not.toMatch(/pay now|amount due|\brelease\b|escrow|\bpaid\b/i);
    const empty = html(
      <ProjectRecordView
        record={{ ...record, milestones: [] }}
        version={null}
        onVersion={() => undefined}
        reason={null}
      />,
    );
    expect(empty).toContain('No milestones on this project.');
  });

  it('draws the snags and issues read only: kind, severity, status, owner, due, overdue in words, photo counts, reopens and history', () => {
    const out = view(null);
    const at = out.indexOf('data-section="issues"');
    expect(at).toBeGreaterThan(0);
    const part = out.slice(at);
    expect(part).toContain('Shutter hinge loose');
    expect(part).toContain('Kitchen');
    expect(part).toContain('Snag');
    expect(part).toContain('Major');
    expect(part).toContain('Reopened');
    expect(part).toContain('Professional');
    expect(part).toContain('28 November 2026');
    expect(part).toContain('3 days overdue');
    expect(part).toContain('2 photos reported, 1 photo of the fix');
    expect(part).toContain('Homeowner: added it');
    expect(part).toContain('Professional: marked it fixed');
    expect(part).toContain('Homeowner: reopened it. Reason: Still loose');
    expect(part).toContain('How it was fixed: Hinge tightened');
    expect(part).toContain('Choose grout colour');
    expect(part).toContain('Bathroom floor');
    expect(part).toContain('Fix accepted');
    expect(part).toContain('Not overdue');
    expect(part).not.toMatch(/<img\b/);
    expect(part).not.toMatch(/<(form|input|textarea|select|button)\b/);
    const empty = html(
      <ProjectRecordView
        record={{ ...record, issues: [] }}
        version={null}
        onVersion={() => undefined}
        reason={null}
      />,
    );
    expect(empty).toContain('No snags or issues on this project.');
  });

  it('draws the handover read only: asked for, lines checked, outstanding, latest pack status', () => {
    const withHandover = AdminProjectRecord.parse({
      ...record,
      status: 'handover',
      handover: {
        requested_at: '2026-11-25T05:00:00.000Z',
        lines: [
          {
            line_key: id(101),
            line_no: 1,
            room: 'Kitchen',
            label: 'Base cabinets 1',
            quantity: 2,
            unit: 'running_ft',
            amount_paise: 100_000,
            estimate_version: 1,
            result: 'changed',
            note: 'Handles changed to brass',
            checked_at: '2026-11-25T06:00:00.000Z',
            changed_in_version: 2,
          },
          {
            line_key: id(102),
            line_no: 2,
            room: null,
            label: 'Cleaning',
            quantity: 1,
            unit: 'nos',
            amount_paise: 0,
            estimate_version: 1,
            result: null,
            note: null,
            checked_at: null,
            changed_in_version: null,
          },
        ],
        outstanding_count: 2,
        latest_export_status: 'ready',
      },
    });
    const out = html(
      <ProjectRecordView
        record={withHandover}
        version={null}
        onVersion={() => undefined}
        reason={null}
      />,
    );
    const at = out.indexOf('data-section="handover"');
    expect(at).toBeGreaterThan(0);
    const part = out.slice(at, out.indexOf('</section>', at));
    expect(part).toContain('Asked for');
    expect(part).toContain('1 of 2 lines checked');
    expect(part).toContain('2 items outstanding');
    expect(part).toContain('Latest handover pack');
    expect(part).toContain('Ready');
    expect(part).toContain('Done, changed');
    expect(part).toContain('In version 2');
    expect(part).toContain('Handles changed to brass');
    expect(part).toContain('Not checked yet');
    expect(part).toContain('Whole job');
    expect(part).not.toContain(model.inr(100_000));
    expect(part).not.toMatch(/<(form|input|textarea|select|button)\b/);
    expect(part).not.toMatch(/<a\b/);
    const none = view(null);
    const noneAt = none.indexOf('data-section="handover"');
    expect(none.slice(noneAt)).toContain('Handover has not been asked for on this project.');
    expect(model.outstandingText(0)).toBe('Nothing outstanding');
    expect(model.EXPORT_STATUS_LABEL.failed).toBe('Could not be made');
  });

  it('draws the closure list read only with the closed date and when handover was accepted (W4.03)', () => {
    const closed = AdminProjectRecord.parse({
      ...record,
      status: 'closed',
      closed_at: '2026-11-28T05:00:00.000Z',
      closure: {
        ready: false,
        missing_count: 0,
        not_done_count: 1,
        approved_at: '2026-11-28T05:00:00.000Z',
        items: [
          {
            kind: 'handover_requested',
            id: null,
            label: 'Handover requested',
            done: true,
            status: 'closed',
          },
          {
            kind: 'line_checked',
            id: id(101),
            label: 'Base cabinets 1',
            done: true,
            status: 'not_done',
          },
        ],
      },
    });
    const out = html(
      <ProjectRecordView
        record={closed}
        version={null}
        onVersion={() => undefined}
        reason={null}
      />,
    );
    const at = out.indexOf('data-section="closure"');
    expect(at).toBeGreaterThan(0);
    const part = out.slice(at, out.indexOf('</section>', at));
    expect(part).toContain('Only the homeowner closes a job');
    expect(part).toContain('Handover accepted');
    expect(part).toContain('Lines marked not done');
    expect(part).toContain('1 line');
    expect(part).toContain('Base cabinets 1');
    expect(part).toContain('not done');
    expect(part).not.toMatch(/<(form|input|textarea|select|button)\b/);
    expect(out).toContain('Closed');
    const none = view(null);
    expect(none.slice(none.indexOf('data-section="closure"'))).toContain(
      'The closure list starts once handover is asked for.',
    );
    expect(model.closureStateText('handover', { ready: false, missing_count: 2 })).toBe(
      '2 items missing',
    );
    expect(model.closureStateText('handover', { ready: true, missing_count: 0 })).toBe(
      'Ready to close',
    );
    expect(
      model.eventLine({ ...record.events[0]!, kind: 'project_closed', fields: [] }).line,
    ).toContain('Accepted handover and closed the job');
  });

  it('writes a history line for each snag event kind', () => {
    const at = '2026-11-23T05:00:00.000Z';
    const line = (kind: (typeof record.events)[number]['kind']) =>
      model.eventLine({ ...record.events[0]!, kind, fields: [], created_at: at }).line;
    expect(line('issue_raised')).toBe('Sharma Woodworks (professional): Added a snag or issue');
    expect(line('issue_updated')).toContain('Changed a snag or issue');
    expect(line('issue_fixed')).toContain('Marked a snag or issue fixed');
    expect(line('issue_accepted')).toContain('Accepted the fix of a snag or issue');
    expect(line('issue_reopened')).toContain('Reopened a snag or issue');
    expect(line('milestone_issue_raised')).toContain('Raised an issue on a milestone');
  });

  it('shows a mismatch between stored totals and the lines as a fact', () => {
    const out = html(<EstimateVersion estimate={{ ...v2, total_paise: v2.total_paise + 1 }} />);
    expect(out).toContain('The stored totals differ from the sum of the lines. Shown as stored.');
  });

  it('draws a cancelled project, a frozen pair, a former member and no versions', () => {
    const out = html(
      <ProjectRecordView
        record={{
          ...record,
          status: 'cancelled',
          cancel_code: 'account_closed',
          cancelled_at: '2026-11-08T05:00:00.000Z',
          frozen: true,
          has_draft: false,
          homeowner: { ...record.homeowner, display_name: 'Former member', is_former_member: true },
          estimates: [],
          events: [
            {
              ...record.events[0]!,
              id: id(20),
              kind: 'project_cancelled',
              actor: null,
              fields: [],
              cancel_code: 'account_closed',
            },
          ],
        }}
        version={null}
        onVersion={() => undefined}
        reason={null}
      />,
    );
    expect(out).toContain('Cancelled when an account was closed');
    expect(out).toContain(model.PROJECT_ADMIN_COPY.frozen);
    expect(out).toContain(model.PROJECT_ADMIN_COPY.noVersions);
    expect(out).not.toContain(`href="/people/${id(3)}"`);
    expect(out).toContain('Tatva: Cancelled when an account was closed');
  });

  it('links each project of a conversation from the report case, and shows nothing when there are none', () => {
    const out = html(
      <ConversationProjectLinks
        projects={[
          {
            id: id(1),
            title: 'Kitchen and living room',
            status: 'active',
            created_at: '2026-11-05T05:00:00.000Z',
            updated_at: '2026-11-07T05:00:00.000Z',
          },
        ]}
      />,
    );
    expect(out).toContain(`href="/projects/${id(1)}"`);
    expect(out).toContain('Projects in this conversation');
    expect(out).toContain('Active, started Thu 5 Nov 2026');
    expect(renderToStaticMarkup(<ConversationProjectLinks projects={[]} />)).toBe('');
  });

  it('uses the quotation unit labels and the contracts totals', () => {
    expect(model.quantityText({ quantity: 12.5, unit: 'sq_ft' })).toMatch(/^12\.5 /);
    expect(model.totalsMatch(v2)).toBe(true);
    expect(model.inr(12_637_800)).toBe('₹1,26,378');
    expect(model.inr(150)).toBe('₹1.50');
  });
});

describe('ADM-PR-02 overdue snags and issues (W4.01)', () => {
  const rows = [
    {
      id: id(51),
      project_id: id(1),
      project_title: 'Kitchen and living room',
      kind: 'snag' as const,
      title: 'Shutter hinge loose',
      severity: 'critical' as const,
      status: 'reopened' as const,
      owner: 'professional' as const,
      due_date: '2026-11-20',
      days_overdue: 14,
    },
    {
      id: id(52),
      project_id: id(6),
      project_title: 'Bathroom',
      kind: 'issue' as const,
      title: 'Choose grout colour',
      severity: 'minor' as const,
      status: 'open' as const,
      owner: null,
      due_date: '2026-12-03',
      days_overdue: 1,
    },
  ];
  const overdue = (over: Partial<Parameters<typeof OverdueIssuesView>[0]> = {}) =>
    html(
      <OverdueIssuesView
        rows={rows}
        reason="Weekly check"
        hasMore={false}
        loadingMore={false}
        moreFailed={false}
        onMore={() => undefined}
        {...over}
      />,
    );

  it('lists the rows read only in the order given, with days overdue in words and a link to each job', () => {
    const out = overdue();
    expect(out).toContain('Overdue snags and issues');
    expect(out).toContain('Opening this list was recorded with your reason: Weekly check.');
    expect(out.indexOf('14 days overdue')).toBeLessThan(out.indexOf('1 day overdue'));
    expect(out).toContain('Critical');
    expect(out).toContain('Reopened');
    expect(out).toContain('Former member');
    expect(out).toContain('20 November 2026');
    expect(out).toContain(`href="/projects/${id(1)}"`);
    expect(out).toContain(`href="/projects/${id(6)}"`);
    expect(out).not.toMatch(/<(form|input|textarea|select|button)\b/);
    expect(out).not.toMatch(/<img\b/);
  });

  it('offers only Load more when there is a next page, and says when nothing is overdue', () => {
    const buttons = [...overdue({ hasMore: true }).matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map(
      (m) => m[1]!.replace(/<[^>]+>/g, ''),
    );
    expect(buttons).toEqual(['Load more']);
    expect(overdue({ rows: [] })).toContain('Nothing is overdue.');
  });

  it('is in the console menu for Operations and Support', () => {
    const item = ADMIN_NAV.flatMap((g) => g.items).find(
      (i) => i.href === '/projects/overdue-issues',
    );
    expect(item).toMatchObject({ screen: 'ADM-PR-02', roles: ['ops', 'support'] });
  });
});

describe('ADM-PR-01 copy (33-PROJECT-RECORD/02 section 3)', () => {
  const files = [
    'src/lib/project-record-admin.ts',
    'src/app/console/(app)/projects/[id]/ProjectRecordView.tsx',
    'src/app/console/(app)/projects/[id]/ProjectRecordScreen.tsx',
    'src/app/console/(app)/projects/[id]/page.tsx',
    'src/components/admin/ConversationProjects.tsx',
    // W4.01 ADM-PR-02.
    'src/app/console/(app)/projects/overdue-issues/page.tsx',
    'src/app/console/(app)/projects/overdue-issues/OverdueIssuesScreen.tsx',
    'src/app/console/(app)/projects/overdue-issues/OverdueIssuesView.tsx',
  ].map((f) => readFileSync(join(process.cwd(), f), 'utf8'));

  it('never uses the banned money words or an em dash, in source or rendered page', () => {
    const rendered = [view(1), view(2)].join('\n');
    for (const text of [...files, rendered]) {
      expect(text).not.toMatch(/escrow|protected|guaranteed|secure payment|\bpaid\b|due to tatva/i);
      // W4.04: an agreed amount is never asked for or let go.
      expect(text).not.toMatch(/pay now|amount due/i);
      expect(text).not.toContain('—');
    }
  });
});
