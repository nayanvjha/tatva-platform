import { fireEvent, screen, within } from '@testing-library/react-native';
import type {
  CheckHandoverLineBody,
  CloseProjectBody,
  ProjectClosure,
  HandoverSummary,
  Project,
  ProjectEventCardPayload,
  ProjectEventKind,
  ProjectExport,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { Linking } from 'react-native';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { projectCardHref, projectCardView } from '@/components/messaging/ProjectEventCard';
import { HOME_SCREEN, PILL } from './copy';
import {
  estimate,
  EXP,
  handoverLine,
  handoverSummary,
  I1,
  KITCHEN,
  L1,
  L2,
  L3,
  LATER,
  PID,
  project,
  projectExport,
  summaryOf,
} from './fixtures';
import { blockingOf, closeBlockedOf, closureHref, dayInWords, withLine } from './handover-api';
import { countInWords, HANDOVER } from './handover-copy';
import { HandoverScreen } from './HandoverScreen';
import { ISSUE } from './issue-copy';
import { IssuesScreen } from './IssuesScreen';
import { projectPill } from './parts';
import { ProjectHomeScreen } from './ProjectHomeScreen';
import { flush, isDisabled, wait, wrap } from './testing';

/**
 * W4.02 PR-06 Handover: the professional's request (with the blocking list of a refusal), the line
 * check room by room, withdraw; the homeowner's read, outstanding items, Add snag and the no-money
 * line; the handover pack states (preparing with progress, ready and opened through a fresh link,
 * failed with retry, the daily limit); the PR-01 row and strip; and the four handover chat cards.
 * The API is mocked by path.
 */

type Opts = { method?: string; body?: unknown; screenId?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
const mockOffline = jest.fn(() => false);
jest.mock('@/lib/connection', () => ({
  ...jest.requireActual<object>('@/lib/connection'),
  useIsOffline: () => mockOffline(),
}));

const base = `/projects/${PID}/handover`;
const exportsPath = `/projects/${PID}/exports`;
const URL = 'https://files.example/pack.pdf?sig=abc';

const job = (over: Partial<Project> = {}) =>
  project({
    status: 'handover',
    my_side: 'professional',
    needs_me: [],
    accepted_estimate_version: 3,
    accepted_at: LATER,
    current_estimate: summaryOf(estimate({ version: 3, status: 'accepted', decided_at: LATER })),
    ...over,
  });

const LINES = [
  handoverLine(),
  handoverLine({
    line_key: L2,
    line_no: 2,
    label: 'Wall cabinets',
    result: 'changed',
    note: 'Handles changed to brass',
    changed_in_version: 3,
  }),
  handoverLine({
    line_key: L3,
    line_no: 3,
    room: 'Living room',
    label: 'TV unit',
    quantity: 1,
    unit: 'nos',
  }),
];

let p: Project;
let s: HandoverSummary;
let checks: CheckHandoverLineBody[];
let requested: unknown[];
let withdrawn: number;
let created: number;
let createError: Error | null;
let requestError: Error | null;
let exportReads: ProjectExport[];

beforeEach(() => {
  jest.clearAllMocks();
  mockOffline.mockReturnValue(false);
  p = job();
  s = handoverSummary({ lines: LINES });
  checks = [];
  requested = [];
  withdrawn = 0;
  created = 0;
  createError = null;
  requestError = null;
  exportReads = [];
  mockRequest.mockImplementation((path, opts) => {
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === base) return Promise.resolve(s);
    if (path === `${base}/request`) {
      requested.push(opts?.body);
      if (requestError) return Promise.reject(requestError);
      p = job();
      s = handoverSummary({ lines: LINES, handover_note: 'Wipe dry' });
      return Promise.resolve(s);
    }
    if (path === `${base}/withdraw`) {
      withdrawn += 1;
      p = job({ status: 'active' });
      s = handoverSummary({ lines: LINES, status: 'active' });
      return Promise.resolve(s);
    }
    if (path.startsWith(`${base}/lines/`)) {
      const key = path.split('/').at(-1)!;
      const body = opts?.body as CheckHandoverLineBody;
      checks.push(body);
      const line = LINES.find((l) => l.line_key === key)!;
      return Promise.resolve({
        ...line,
        result: body.result,
        note: body.note ?? null,
        checked_at: LATER,
      });
    }
    if (path === exportsPath && opts?.method === 'POST') {
      created += 1;
      return createError ? Promise.reject(createError) : Promise.resolve(projectExport());
    }
    if (path === `${exportsPath}/${EXP}`) {
      const next = exportReads.length > 1 ? exportReads.shift()! : exportReads[0];
      return next ? Promise.resolve(next) : Promise.reject(new Error('no export'));
    }
    if (path.startsWith(`/projects/${PID}/issues?`))
      return Promise.resolve({ data: [], next_cursor: null, rooms: [KITCHEN] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async (pollMs = 5) => {
  wrap(<HandoverScreen id={PID} pollMs={pollMs} />, 360);
  await flush();
};

describe('PR-06 handover, professional', () => {
  it('asks for handover with a care note from an active job', async () => {
    p = job({ status: 'active' });
    s = handoverSummary({ status: 'active', requested_at: null });
    await show();
    expect(screen.getByText(HANDOVER.state.notRequested)).toBeTruthy();
    expect(screen.queryByTestId('pack-panel')).toBeNull();
    fireEvent.press(screen.getByTestId('handover-request-open'));
    fireEvent.changeText(screen.getByTestId('handover-note'), '  Wipe dry  ');
    fireEvent.press(screen.getByTestId('handover-request-go'));
    await flush();
    expect(requested).toEqual([{ handover_note: 'Wipe dry' }]);
    expect(mockRequest).toHaveBeenCalledWith(
      `${base}/request`,
      expect.objectContaining({ method: 'POST', screenId: 'PR-06' }),
    );
    expect(screen.getByText(HANDOVER.requestedToast)).toBeTruthy();
    expect(screen.getByText('Wipe dry')).toBeTruthy();
    expect(screen.getByTestId('pack-panel')).toBeTruthy();
  });

  it('lists what blocks a refused request in plain words, with links', async () => {
    p = job({
      status: 'active',
      current_estimate: summaryOf(estimate({ version: 4, status: 'sent' })),
    });
    s = handoverSummary({
      status: 'active',
      requested_at: null,
      issues: [
        {
          id: I1,
          kind: 'snag',
          title: 'Shutter hinge loose',
          status: 'fixed',
          severity: 'major',
          accepted_at: null,
        },
      ],
    });
    requestError = new ApiError('PROJECT_STATE', 409, 'r', {
      reason: 'not_ready',
      blocking: [
        { reason: 'change_waiting', ref_id: null, title: null, status: 'sent' },
        { reason: 'open_issue', ref_id: I1, title: null, status: 'fixed' },
      ],
    });
    await show();
    fireEvent.press(screen.getByTestId('handover-request-open'));
    fireEvent.press(screen.getByTestId('handover-request-go'));
    await flush();
    const box = screen.getByTestId('handover-blocking');
    expect(within(box).getByText(HANDOVER.notReadyTitle)).toBeTruthy();
    expect(within(box).getByText(HANDOVER.blocking.change_waiting)).toBeTruthy();
    expect(within(box).getByText('Snag not accepted yet: Shutter hinge loose')).toBeTruthy();
    fireEvent.press(screen.getByTestId('blocking-open_issue-1'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/issues/${I1}`);
    fireEvent.press(screen.getByTestId('blocking-change_waiting-0'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/changes/4`);
    expect(screen.queryByTestId('check-sheet')).toBeNull();
  });

  it('reads the blocking list only from a not_ready refusal', () => {
    expect(blockingOf(new ApiError('PROJECT_STATE', 409, 'r', { reason: 'frozen' }))).toBeNull();
    expect(blockingOf(new Error('x'))).toBeNull();
    expect(
      blockingOf(new ApiError('PROJECT_STATE', 409, 'r', { reason: 'not_ready', blocking: [] })),
    ).toEqual([]);
  });

  it('shows the lines room by room with the result in words, and checks a line', async () => {
    await show();
    expect(screen.getByText('Kitchen')).toBeTruthy();
    expect(screen.getByText('Living room')).toBeTruthy();
    const first = screen.getByTestId(`handover-line-${L1}`);
    expect(within(first).getByText(HANDOVER.unchecked)).toBeTruthy();
    expect(within(first).getByText('12 running ft')).toBeTruthy();
    const second = screen.getByTestId(`handover-line-${L2}`);
    expect(within(second).getByText('Done, changed')).toBeTruthy();
    expect(within(second).getByText('Note: Handles changed to brass')).toBeTruthy();
    expect(screen.getByText('1 of 3 lines checked', { exact: false })).toBeTruthy();
    // No amount on the page.
    expect(screen.queryByText(/₹/)).toBeNull();

    fireEvent.press(screen.getByTestId(`handover-check-${L1}`));
    fireEvent.press(screen.getByTestId('check-save'));
    expect(screen.getByText(HANDOVER.checkPick)).toBeTruthy();
    fireEvent.press(screen.getByTestId('check-result-as_agreed'));
    fireEvent.changeText(screen.getByTestId('check-note'), 'Fitted as drawn');
    fireEvent.press(screen.getByTestId('check-save'));
    await flush();
    expect(checks).toEqual([{ result: 'as_agreed', note: 'Fitted as drawn' }]);
    expect(mockRequest).toHaveBeenCalledWith(
      `${base}/lines/${L1}`,
      expect.objectContaining({ method: 'PUT' }),
    );
    const after = screen.getByTestId(`handover-line-${L1}`);
    expect(within(after).getByText('Done as agreed')).toBeTruthy();
    expect(screen.getByText('2 of 3 lines checked', { exact: false })).toBeTruthy();
    expect(screen.getByText(HANDOVER.checkSavedToast)).toBeTruthy();
  });

  it('opens the changes page from "Changed in version 3"', async () => {
    await show();
    fireEvent.press(screen.getByTestId(`handover-changed-${L2}`));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/changes/3`);
  });

  it('withdraws the request after a confirm', async () => {
    await show();
    fireEvent.press(screen.getByTestId('handover-withdraw'));
    fireEvent.press(screen.getByTestId('handover-withdraw-go'));
    await flush();
    expect(withdrawn).toBe(1);
    expect(screen.getByText(HANDOVER.withdrawnToast)).toBeTruthy();
    expect(screen.queryByTestId('handover-withdraw')).toBeNull();
    expect(screen.getByTestId('handover-request-open')).toBeTruthy();
    expect(
      screen.getByText(
        'Handover was asked for on 9 November 2026, then the job went back to in progress.',
      ),
    ).toBeTruthy();
  });

  it('keeps the page readable offline with the writes disabled', async () => {
    mockOffline.mockReturnValue(true);
    await show();
    expect(isDisabled(screen.getByTestId(`handover-check-${L1}`))).toBe(true);
    expect(isDisabled(screen.getByTestId('handover-withdraw'))).toBe(true);
    expect(isDisabled(screen.getByTestId('pack-make'))).toBe(true);
  });
});

describe('PR-06 handover, homeowner', () => {
  beforeEach(() => {
    p = job({ my_side: 'homeowner' });
  });

  it('reads the check without check controls, with outstanding items counted first', async () => {
    await show();
    expect(screen.queryByTestId(`handover-check-${L1}`)).toBeNull();
    expect(screen.queryByTestId('handover-withdraw')).toBeNull();
    const out = screen.getByTestId('handover-outstanding');
    expect(within(out).getByText('2 items outstanding')).toBeTruthy();
    expect(within(out).getByText('Line not checked yet: Base cabinets')).toBeTruthy();
    expect(within(out).getByText(HANDOVER.notReady)).toBeTruthy();
    const header = within(out).getByRole('header');
    expect(header.props.accessibilityLabel).toBe('Outstanding items. 2 items outstanding');
    expect(screen.getByTestId('handover-no-money')).toHaveTextContent(
      'Tatva records what you and Ankit Mehra agreed. Tatva does not collect, hold or release money.',
    );
  });

  it('says ready when nothing is outstanding and links an open snag', async () => {
    s = handoverSummary({
      lines: LINES.map((l) => ({ ...l, result: 'as_agreed' as const })),
    });
    await show();
    expect(screen.getByText(HANDOVER.outstandingNone)).toBeTruthy();
    expect(screen.getByText(HANDOVER.ready)).toBeTruthy();
  });

  it('adds a snag through the W4.01 sheet with the plan rooms', async () => {
    await show();
    expect(screen.getByText(HANDOVER.snagBody('Ankit'))).toBeTruthy();
    fireEvent.press(screen.getByTestId('handover-add-snag'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/issues?filter=open`,
      expect.anything(),
    );
    expect(screen.getByTestId('snag-sheet')).toBeTruthy();
  });

  it('may still add a snag from the snag list while the job waits for handover', async () => {
    wrap(<IssuesScreen id={PID} />);
    await flush();
    expect(screen.getByText(ISSUE.handoverTitle)).toBeTruthy();
    expect(screen.getByTestId('issue-add')).toBeTruthy();
  });

  it('keeps the snag list read only for the professional during handover', async () => {
    p = job();
    wrap(<IssuesScreen id={PID} />);
    await flush();
    expect(screen.getByText(ISSUE.closed)).toBeTruthy();
    expect(screen.queryByTestId('issue-add')).toBeNull();
  });

  it('shows not available for a stranger and "not under way" for a proposed job', async () => {
    mockRequest.mockImplementation(() => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')));
    const first = wrap(<HandoverScreen id={PID} />);
    await flush();
    expect(screen.getByText(HANDOVER.notFoundTitle)).toBeTruthy();
    first.unmount();
    mockRequest.mockImplementation(() =>
      Promise.reject(new ApiError('PROJECT_STATE', 409, 'r', { reason: 'proposed' })),
    );
    wrap(<HandoverScreen id={PID} />);
    await flush();
    expect(screen.getByText(HANDOVER.notYetTitle)).toBeTruthy();
  });
});

describe('PR-06 handover pack', () => {
  it('makes the pack, shows progress, then opens it through a fresh link', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    exportReads = [
      projectExport({
        status: 'rendering',
        stage: 'drawing_pages',
        progress_done: 1,
        progress_total: 3,
      }),
      projectExport({
        status: 'ready',
        stage: 'ready',
        progress_done: 3,
        progress_total: 3,
        page_count: 6,
        url: URL,
      }),
    ];
    await show();
    fireEvent.press(screen.getByTestId('pack-make'));
    await flush();
    expect(created).toBe(1);
    expect(screen.getByTestId('pack-preparing')).toBeTruthy();
    expect(screen.queryByTestId('pack-make')).toBeNull();
    await wait(20);
    await flush();
    expect(screen.getByText('Drawing the pages. Step 1 of 3')).toBeTruthy();
    const bar = screen.getByTestId('pack-progress');
    expect(bar.props.accessibilityRole).toBe('progressbar');
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 3, now: 1 });
    await wait(20);
    await flush();
    expect(screen.getByTestId('pack-ready')).toBeTruthy();
    expect(
      screen.getByText('Kitchen and living room, handover pack.pdf. PDF, 6 pages'),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('pack-open'));
    await flush();
    expect(open).toHaveBeenCalledWith(URL);
    open.mockRestore();
  });

  it('follows an export already being made when the page opens', async () => {
    s = handoverSummary({
      lines: LINES,
      latest_export: projectExport({ status: 'rendering', stage: 'reading_record' }),
    });
    exportReads = [projectExport({ status: 'ready', stage: 'ready', url: URL, page_count: 1 })];
    await show();
    expect(screen.getByTestId('pack-preparing')).toBeTruthy();
    await wait(20);
    await flush();
    expect(screen.getByTestId('pack-ready')).toBeTruthy();
    expect(
      screen.getByText('Kitchen and living room, handover pack.pdf. PDF, 1 page'),
    ).toBeTruthy();
  });

  it('keeps reading while an unchanged export is still waiting to start', async () => {
    exportReads = [
      projectExport(),
      projectExport(),
      projectExport({ status: 'ready', stage: 'ready', url: URL, page_count: 2 }),
    ];
    await show();
    fireEvent.press(screen.getByTestId('pack-make'));
    await flush();
    expect(screen.getByText(HANDOVER.stage.queued)).toBeTruthy();
    for (let n = 0; n < 4 && !screen.queryByTestId('pack-ready'); n += 1) {
      await wait(20);
      await flush();
    }
    expect(screen.getByTestId('pack-ready')).toBeTruthy();
  });

  it('says a failed pack could not be made and tries again', async () => {
    s = handoverSummary({
      lines: LINES,
      latest_export: projectExport({ status: 'failed', stage: 'failed', error_code: 'render' }),
    });
    await show();
    expect(screen.getByTestId('pack-failed')).toHaveTextContent(HANDOVER.packFailed);
    const retry = screen.getByTestId('pack-make');
    expect(within(retry).getByText(HANDOVER.packRetry)).toBeTruthy();
    fireEvent.press(retry);
    await flush();
    expect(created).toBe(1);
    expect(screen.getByTestId('pack-preparing')).toBeTruthy();
  });

  it('says when the daily limit is reached', async () => {
    createError = new ApiError('RATE_LIMITED', 429, 'r');
    await show();
    fireEvent.press(screen.getByTestId('pack-make'));
    await flush();
    expect(screen.getByTestId('pack-error')).toHaveTextContent(HANDOVER.packLimited);
  });
});

describe('PR-06 helpers', () => {
  it('works out the counts again after one line is checked', () => {
    const next = withLine(s, { ...LINES[0]!, result: 'not_done' });
    expect(next.checked_count).toBe(2);
    expect(next.outstanding.map((o) => o.kind)).toEqual(['line_not_done', 'line_unchecked']);
    expect(next.ready).toBe(false);
  });

  it('writes an instant as a date in India time', () => {
    expect(dayInWords('2026-11-09T20:00:00.000Z')).toBe('10 November 2026');
  });
});

describe('PR-01 handover entry points', () => {
  const home = () =>
    mockRequest.mockImplementation((path) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === `/projects/${PID}/estimates`)
        return Promise.resolve({ data: [p.current_estimate] });
      if (path === '/design/projects') return Promise.resolve({ items: [] });
      if (path.startsWith(`/projects/${PID}/issues?`))
        return Promise.resolve({ data: [], next_cursor: null, rooms: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });

  it('shows "Handover to review" to the homeowner and opens PR-06', async () => {
    p = job({ my_side: 'homeowner' });
    home();
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    expect(screen.getByText(HANDOVER.needsTitle)).toBeTruthy();
    expect(within(screen.getByTestId('record-head')).getByText(PILL.handover)).toBeTruthy();
    fireEvent.press(screen.getByTestId('needs-handover-open'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/handover`);
  });

  it('gives the professional a Handover row and no strip', async () => {
    p = job({ status: 'active' });
    home();
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    expect(screen.queryByTestId('needs-handover')).toBeNull();
    expect(screen.getByText(HANDOVER.rowSub.active)).toBeTruthy();
    fireEvent.press(screen.getByTestId('handover-row'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/handover`);
  });

  it('has no Handover row before an estimate is accepted', async () => {
    p = job({ status: 'proposed', accepted_estimate_version: null, accepted_at: null });
    home();
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    expect(screen.queryByTestId('handover-row')).toBeNull();
  });

  it('marks a job in handover with its own pill, not "Closed"', () => {
    expect(projectPill(job())).toBe('handover');
    expect(projectPill(job({ status: 'closed' }))).toBe('closed');
  });
});

describe('handover chat cards', () => {
  const card = (kind: ProjectEventKind, over: Partial<ProjectEventCardPayload> = {}) =>
    ({
      type: 'project_event',
      event_id: '00000000-0000-4000-8000-0000000000b1',
      project_id: PID,
      kind,
      title: 'Kitchen and living room',
      professional_name: 'Ankit Mehra',
      ...over,
    }) as ProjectEventCardPayload;

  it('handover requested opens PR-06, with no amount', () => {
    const home = projectCardView(card('handover_requested'), 'homeowner', false, 'Ankit');
    expect(home).toMatchObject({
      title: 'Ankit asked for handover',
      action: 'Review handover',
      amount: null,
    });
    expect(projectCardHref(home.target)).toBe(`/record/${PID}/handover`);
    expect(projectCardView(card('handover_requested'), 'professional', true, 'Priya').title).toBe(
      'You asked for handover',
    );
  });

  it('withdrawn opens the project; returned opens the snag that returned it', () => {
    const w = projectCardView(card('handover_withdrawn'), 'homeowner', false, 'Ankit');
    expect(w.title).toBe('Ankit withdrew the handover request');
    expect(projectCardHref(w.target)).toBe(`/record/${PID}`);
    const r = projectCardView(
      card('handover_returned', { issue_id: I1, issue_title: 'Shutter hinge loose' }),
      'professional',
      false,
      'Priya',
    );
    expect(r).toMatchObject({
      title: 'Priya added a snag, so the job is back in progress',
      line: 'Kitchen and living room. Shutter hinge loose',
      amount: null,
    });
    expect(projectCardHref(r.target)).toBe(`/record/${PID}/issues/${I1}`);
  });

  it('a line check reads as a handover update', () => {
    const c = projectCardView(card('handover_line_checked'), 'homeowner', false, 'Ankit');
    expect(c.title).toBe('Ankit checked a line for handover');
    expect(projectCardHref(c.target)).toBe(`/record/${PID}/handover`);
  });
});

describe('W4.03 accept handover and the closed job', () => {
  const NO_MONEY =
    'Tatva records what you and Ankit Mehra agreed. Tatva does not collect, hold or release money.';
  const HASH = 'a'.repeat(64);
  const closure = (over: Partial<ProjectClosure> = {}): ProjectClosure => ({
    project_id: PID,
    status: 'handover',
    ready: true,
    items: [
      {
        kind: 'handover_requested',
        id: null,
        label: 'Handover requested',
        done: true,
        status: 'handover',
      },
      {
        kind: 'estimate_accepted',
        id: null,
        label: 'An estimate agreed',
        done: true,
        status: null,
      },
      { kind: 'line_checked', id: L1, label: 'Base cabinets', done: true, status: 'as_agreed' },
      { kind: 'line_checked', id: L3, label: 'TV unit', done: true, status: 'not_done' },
      {
        kind: 'issue_accepted',
        id: I1,
        label: 'Shutter hinge loose',
        done: true,
        status: 'accepted',
      },
    ],
    missing_count: 0,
    not_done_count: 2,
    accepted_estimate_version: 3,
    latest_pack_hash: HASH,
    closed_at: null,
    approval: null,
    wording_version: 'handover-accept-v1',
    wording: `I accept handover of Kitchen and living room and close the job. ${NO_MONEY}`,
    no_money_line: NO_MONEY,
    ...over,
  });
  let c: ProjectClosure;
  let closes: CloseProjectBody[];
  let closeError: Error | null;

  beforeEach(() => {
    p = job({ my_side: 'homeowner' });
    s = handoverSummary({
      lines: LINES.map((l, n) => ({ ...l, result: n === 0 ? 'as_agreed' : ('not_done' as const) })),
    });
    c = closure();
    closes = [];
    closeError = null;
    const inner = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/projects/${PID}/closure`) return Promise.resolve(c);
      if (path === `/projects/${PID}/close`) {
        closes.push(opts?.body as CloseProjectBody);
        if (closeError) return Promise.reject(closeError);
        p = job({ my_side: 'homeowner', status: 'closed', closed_at: LATER });
        s = { ...s, status: 'closed' };
        c = closure({ status: 'closed', ready: false, closed_at: LATER });
        return Promise.resolve(c);
      }
      return inner(path, opts);
    });
  });

  it('names the button "Accept handover and close the job" and confirms on one sheet', async () => {
    await show();
    const open = screen.getByTestId('handover-accept-open');
    expect(open.props.accessibilityLabel).toBe(HANDOVER.acceptA11y);
    expect(isDisabled(open)).toBe(false);
    fireEvent.press(open);
    const sheet = screen.getByTestId('accept-sheet');
    expect(within(sheet).getByTestId('fixed-line')).toHaveTextContent(NO_MONEY);
    expect(within(sheet).getByTestId('accept-not-done')).toHaveTextContent(
      'Two lines are marked not done. By accepting, you agree to close with them as they are.',
    );
    expect(within(sheet).getByText('TV unit')).toBeTruthy();
    expect(within(sheet).getByText(HANDOVER.acceptPack)).toBeTruthy();
    expect(screen.getByTestId('accept-confirm').props.accessibilityLabel).toBe(HANDOVER.acceptA11y);
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(closes).toEqual([
      {
        accepted_estimate_version: 3,
        wording_version: 'handover-accept-v1',
        pack_content_hash: HASH,
      },
    ]);
    expect(screen.getByText(HANDOVER.acceptedToast)).toBeTruthy();
    expect(screen.getByText(HANDOVER.closedOn(dayInWords(LATER)))).toBeTruthy();
    expect(screen.queryByTestId('handover-accept-open')).toBeNull();
  });

  it('lists what is missing with links and keeps the button off until ready', async () => {
    c = closure({
      ready: false,
      missing_count: 1,
      items: [
        ...closure().items.slice(0, 4),
        {
          kind: 'issue_accepted',
          id: I1,
          label: 'Shutter hinge loose',
          done: false,
          status: 'fixed',
        },
      ],
    });
    await show();
    expect(isDisabled(screen.getByTestId('handover-accept-open'))).toBe(true);
    const missing = screen.getByTestId('accept-missing');
    expect(within(missing).getByText('Snag not accepted yet: Shutter hinge loose')).toBeTruthy();
    fireEvent.press(screen.getByTestId('missing-issue_accepted-0'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/issues/${I1}`);
  });

  it('shows a close_blocked refusal as a list and reads again', async () => {
    closeError = new ApiError('PROJECT_STATE', 409, 'x', {
      reason: 'close_blocked',
      items: [{ kind: 'issue_accepted', id: I1, status: 'open' }],
    });
    await show();
    fireEvent.press(screen.getByTestId('handover-accept-open'));
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(screen.getByTestId('close-blocked')).toBeTruthy();
    expect(screen.getByText(HANDOVER.closeBlockedTitle)).toBeTruthy();
  });

  it('the professional never sees Accept handover', async () => {
    p = job();
    await show();
    expect(screen.queryByTestId('handover-accept-open')).toBeNull();
  });

  it('reads close_blocked items and links only snags, milestones and the estimate', () => {
    const e = new ApiError('PROJECT_STATE', 409, 'x', {
      reason: 'close_blocked',
      items: [{ kind: 'line_checked', id: L1, status: null }],
    });
    expect(closeBlockedOf(e)).toEqual([{ kind: 'line_checked', id: L1, status: null }]);
    expect(
      closeBlockedOf(new ApiError('PROJECT_STATE', 409, 'x', { reason: 'not_ready' })),
    ).toBeNull();
    expect(closureHref(PID, { kind: 'line_checked', id: L1 })).toBeNull();
    expect(closureHref(PID, { kind: 'milestone_confirmed', id: I1 })).toBe(
      `/record/${PID}/milestones/${I1}`,
    );
    expect(countInWords(2)).toBe('two');
    expect(countInWords(12)).toBe('12');
  });

  it('PR-01 shows a closed job with its date, no actions, and Download record', async () => {
    p = job({ my_side: 'homeowner', status: 'closed', closed_at: LATER });
    mockRequest.mockImplementation((path) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === `/projects/${PID}/estimates`)
        return Promise.resolve({ data: [p.current_estimate] });
      if (path === '/design/projects') return Promise.resolve({ items: [] });
      if (path.startsWith(`/projects/${PID}/issues?`))
        return Promise.resolve({ data: [], next_cursor: null, rooms: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    const closed = screen.getByTestId('closed-state');
    expect(within(closed).getByText(HOME_SCREEN.closedBody)).toBeTruthy();
    expect(within(screen.getByTestId('record-head')).getByText(PILL.closed)).toBeTruthy();
    expect(screen.queryByTestId('needs-handover')).toBeNull();
    fireEvent.press(screen.getByTestId('closed-download'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/handover`);
  });

  it('the closed card reads "Priya accepted handover" and opens PR-06', () => {
    const card = {
      type: 'project_event',
      event_id: '00000000-0000-4000-8000-0000000000b2',
      project_id: PID,
      kind: 'project_closed',
      title: 'Kitchen and living room',
      professional_name: 'Ankit Mehra',
    } as ProjectEventCardPayload;
    const v = projectCardView(card, 'professional', false, 'Priya');
    expect(v).toMatchObject({
      title: 'Priya accepted handover',
      line: 'Kitchen and living room is closed.',
      amount: null,
    });
    expect(projectCardHref(v.target)).toBe(`/record/${PID}/handover`);
    expect(projectCardView(card, 'homeowner', true, 'Ankit').title).toBe('You accepted handover');
  });
});
