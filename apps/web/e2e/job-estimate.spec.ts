import { expect, type Page, test } from '@playwright/test';
import { expectNoSeriousAxe } from './ai-workspace-helpers';

// MVP-T28: the homeowner reads an estimate on the web (lines by room, GST, total, payment terms,
// earlier versions) and accepts or declines it. The test server runs with SPINE_E2E=on; the browser's
// API calls are answered here by a small in-memory job, so each decision changes what the next read
// returns, as the API does. CI runs it beside job-decisions.spec.ts. TEST FIXTURES only.
const on = process.env.SPINE_E2E === 'on';
test.skip(!on, 'SPINE_E2E=on only');

const PID = '00000000-0000-4000-8000-00000000b010';
const JOB = '00000000-0000-4000-8000-00000000b021';
const T1 = '2026-11-20T06:00:00.000Z';
const T2 = '2026-12-01T06:00:00.000Z';

const lines = [
  {
    line_no: 1,
    line_key: '00000000-0000-4000-8000-00000000b101',
    room: 'Kitchen',
    kind: 'item',
    label: 'Base cabinets',
    quantity: 12,
    unit: 'running_ft',
    rate_paise: 450_000,
    amount_paise: 5_400_000,
    spec: { width_mm: 600, depth_mm: 560, height_mm: 720, material_label: 'BWP plywood' },
    source: null,
  },
  {
    line_no: 2,
    line_key: '00000000-0000-4000-8000-00000000b102',
    room: 'Living room',
    kind: 'item',
    label: 'TV unit',
    quantity: 1,
    unit: 'nos',
    rate_paise: 4_600_000,
    amount_paise: 4_600_000,
    spec: null,
    source: null,
  },
];

function world(opts: { planStale?: boolean } = {}) {
  const s = { v2: 'sent', calls: [] as string[] };
  const v2 = () => ({
    version: 2,
    status: s.v2,
    payment_terms: '40% on signing, 50% at carcass fixing, 10% at handover.',
    change_reason: 'Moved the TV unit to the living room wall',
    gst_mode: 'exclusive',
    gst_rate_percent: 18,
    subtotal_paise: 10_000_000,
    gst_paise: 1_800_000,
    total_paise: 11_800_000,
    lines,
    milestones: [
      {
        seq: 1,
        milestone_key: '00000000-0000-4000-8000-00000000b201',
        title: 'Carcass fixed',
        planned_date: '2026-12-20',
        agreed_condition: 'All base and wall carcasses fixed and levelled',
        agreed_amount_paise: 5_900_000,
      },
    ],
    sent_at: T2,
    decided_at: s.v2 === 'sent' ? null : T2,
    created_at: T2,
    updated_at: T2,
  });
  const v1 = () => ({
    ...v2(),
    version: 1,
    status: 'declined',
    change_reason: null,
    lines: [lines[0]],
    milestones: [],
    subtotal_paise: 5_400_000,
    gst_mode: null,
    gst_rate_percent: null,
    gst_paise: null,
    total_paise: 5_400_000,
    sent_at: T1,
    decided_at: T1,
    created_at: T1,
    updated_at: T1,
  });
  const summary = (e: {
    version: number;
    status: string;
    total_paise: number;
    lines: unknown[];
    sent_at: string;
    decided_at: string | null;
  }) => ({
    version: e.version,
    status: e.status,
    total_paise: e.total_paise,
    line_count: e.lines.length,
    sent_at: e.sent_at,
    decided_at: e.decided_at,
  });
  const project = () => ({
    id: JOB,
    conversation_id: '00000000-0000-4000-8000-00000000b051',
    title: 'Kitchen and living room',
    status: s.v2 === 'accepted' ? 'active' : 'proposed',
    my_side: 'homeowner',
    professional_name: 'Ankit Sharma Interiors',
    homeowner: { display_name: 'Priya Kapoor', is_former_member: false },
    design: null,
    board_id: null,
    accepted_estimate_version: s.v2 === 'accepted' ? 2 : null,
    accepted_at: s.v2 === 'accepted' ? T2 : null,
    closed_at: null,
    cancelled_at: null,
    cancel_code: null,
    cancel_reason: null,
    current_estimate: summary(v2()),
    needs_me: s.v2 === 'sent' ? ['review_estimate'] : [],
    frozen: false,
    created_at: T1,
    updated_at: T2,
  });
  const staleness = () => ({
    stale: !!opts.planStale,
    reason: opts.planStale ? 'plan_changed' : null,
    plan_id: null,
    from_plan_version: null,
    to_plan_version: null,
    changed: opts.planStale
      ? [
          {
            line_key: lines[0]!.line_key,
            boq_line_id: 'boq-1',
            label: 'Base cabinets',
            room: 'Kitchen',
            old_quantity: 12,
            new_quantity: 14,
            unit: 'rft',
          },
        ]
      : [],
    removed: [],
    added: [],
    spec_changed: [],
  });
  return { s, project, v1, v2, summary, staleness };
}

async function route(page: Page, w: ReturnType<typeof world>) {
  await page.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const p = u.pathname.replace('/api/v1', '');
    const method = r.request().method();
    const json = (status: number, body: unknown) =>
      r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (method === 'POST') w.s.calls.push(`${p} ${r.request().postData() ?? ''}`);
    const j = `/projects/${JOB}`;
    if (p === j && method === 'GET') return json(200, w.project());
    if (p === `${j}/milestones`) return json(200, { data: [] });
    if (p === `${j}/issues`) return json(200, { data: [], next_cursor: null, rooms: [] });
    if (p === `${j}/estimates`) return json(200, { data: [w.summary(w.v1()), w.summary(w.v2())] });
    if (p === `${j}/estimates/1`) return json(200, w.v1());
    if (p === `${j}/estimates/2`) return json(200, w.v2());
    if (p === `${j}/estimates/2/staleness`) return json(200, w.staleness());
    if (p === `${j}/estimates/2/accept`) {
      w.s.v2 = 'accepted';
      return json(200, w.project());
    }
    if (p === `${j}/estimates/2/decline`) {
      w.s.v2 = 'declined';
      return json(200, w.project());
    }
    // Everything else (the shell's own reads) goes to the stub API.
    const res = await r.fetch({ url: `http://127.0.0.1:4100${u.pathname}${u.search}` });
    return r.fulfill({ response: res });
  });
}

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    {
      name: '__Host-tatva_member',
      value: 'e2e-spine',
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
});

const jobUrl = `http://localhost:3000/projects/${PID}/jobs/${JOB}`;

test('the homeowner reads the estimate by room with GST and terms, then accepts it', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world();
  await route(page, w);
  await page.goto(jobUrl);

  const est = page.getByTestId('estimate');
  await expect(est).toHaveAttribute('data-version', '2');
  await expect(est.getByRole('heading', { level: 3 }).filter({ hasText: 'Kitchen' })).toBeVisible();
  await expect(
    est.getByRole('heading', { level: 3 }).filter({ hasText: 'Living room' }),
  ).toBeVisible();
  await expect(est).toContainText('Base cabinets');
  await expect(est).toContainText('Version 2, sent 1 Dec 2026');
  await expect(est).toContainText('600 x 560 x 720 mm. BWP plywood');
  await expect(est).toContainText('Reason from Ankit');
  await expect(est).toContainText('Moved the TV unit to the living room wall');
  const totals = page.getByTestId('totals');
  await expect(totals).toContainText('Subtotal₹1,00,000');
  await expect(totals).toContainText('GST at 18%, added by Ankit₹18,000');
  await expect(totals).toContainText('Estimate total₹1,18,000');
  const terms = page.getByTestId('terms');
  await expect(terms).toContainText('Payment terms, written by Ankit Sharma Interiors');
  await expect(terms).toContainText('40% on signing');
  await expect(est).toContainText('Carcass fixed, planned for 20 Dec 2026, ₹59,000');

  // An earlier version opens read only, with what happened to it.
  const versions = page.getByRole('group', { name: 'Versions' });
  await versions.getByRole('button', { name: 'Version 1' }).click();
  await expect(est).toHaveAttribute('data-version', '1');
  await expect(est).toContainText('You asked for changes');
  await expect(totals).toContainText('GSTNot added');
  await expect(totals).toContainText('Estimate total₹54,000');
  await versions.getByRole('button', { name: 'Version 2, newest' }).click();
  await expect(est).toHaveAttribute('data-version', '2');

  // Accept through the approval sheet: the version and total seen are sent.
  await page.getByRole('button', { name: 'Accept estimate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Accept estimate' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Estimate accepted' })).toBeVisible();
  expect(w.s.calls).toEqual([
    `/projects/${JOB}/estimates/2/accept {"version":2,"total_paise":11800000}`,
  ]);
  await expect(page.getByTestId('decision-estimate')).toHaveCount(0);
  await expect(est).toContainText('Version 2, accepted 1 Dec 2026');
  await expect(totals).toContainText('Agreed amount₹1,18,000');
});

test('the homeowner declines the estimate on the web', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world();
  await route(page, w);
  await page.goto(jobUrl);

  await page.getByRole('button', { name: 'Decline this version' }).click();
  const d = page.getByRole('alertdialog', { name: 'Decline version 2?' });
  await expect(d).toContainText('Ankit will be told you asked for changes.');
  await d.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Estimate declined' })).toBeVisible();
  expect(w.s.calls).toEqual([
    `/projects/${JOB}/estimates/2/decline {"version":2,"total_paise":11800000}`,
  ]);
  const est = page.getByTestId('estimate');
  await expect(est).toContainText('You asked for changes');
  await expect(est).toContainText('Ankit can send a new version.');
});

test('a version whose plan changed cannot be accepted', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world({ planStale: true });
  await route(page, w);
  await page.goto(jobUrl);

  await expect(page.getByRole('button', { name: 'Accept estimate' })).toBeDisabled();
  await expect(page.getByTestId('decision-plan-stale')).toContainText(
    'Ankit needs to recalculate and send it again',
  );
  const stale = page.getByTestId('plan-stale');
  await expect(stale).toContainText('Plan changed since this estimate');
  await expect(stale).toContainText('Base cabinets: 12 rft before, 14 rft now');
  // As on the phone, neither accept nor decline is offered until a new version is sent.
  await expect(page.getByRole('button', { name: 'Decline this version' })).toBeDisabled();
  expect(w.s.calls).toEqual([]);
});

// MVP-T51: the estimate on the job page passes axe.
test('the estimate page passes axe (MVP-T51)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world();
  await route(page, w);
  await page.goto(jobUrl);
  await expect(page.getByTestId('estimate')).toHaveAttribute('data-version', '2');
  await expectNoSeriousAxe(page);
});
