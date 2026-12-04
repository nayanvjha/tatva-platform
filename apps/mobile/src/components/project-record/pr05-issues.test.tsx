import { fireEvent, screen, within } from '@testing-library/react-native';
import type { Project, ProjectIssue, RaiseIssueBody } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { color } from '@/theme';
import {
  estimate,
  I1,
  I2,
  issue,
  issueDetail,
  KITCHEN,
  LATER,
  PID,
  project,
  summaryOf,
} from './fixtures';
import { addDays, defaultDue } from './issue-api';
import { ISSUE } from './issue-copy';
import { IssuesScreen } from './IssuesScreen';
import { todayIst } from './milestone-api';
import { ProjectHomeScreen } from './ProjectHomeScreen';
import { flush, isDisabled, wrap } from './testing';

/**
 * W4.01 PR-05 Snags and issues: filters, the overdue row (days in words and the danger token), the
 * empty, frozen and offline states, paging, the Add snag sheet and the PR-01 entry points. The API,
 * the picker and the upload are mocked by path.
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
const mockPick = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('@/lib/room-photo', () => ({
  pickRoomPhoto: (...a: unknown[]) => mockPick(...a),
}));
const mockUpload = jest.fn<Promise<{ fileId: string }>, unknown[]>();
jest.mock('@/lib/upload', () => ({
  uploadFile: (...a: unknown[]) => mockUpload(...a),
  failureMessage: () => "We couldn't upload this photo. Try again.",
}));

const F1 = '00000000-0000-4000-8000-00000000f0f1';
const F2 = '00000000-0000-4000-8000-00000000f0f2';
const list = `/projects/${PID}/issues`;

const active = (over: Partial<Project> = {}) =>
  project({
    status: 'active',
    needs_me: [],
    accepted_estimate_version: 1,
    accepted_at: LATER,
    current_estimate: summaryOf(estimate({ status: 'accepted', decided_at: LATER })),
    ...over,
  });

let p: Project;
let byFilter: Record<string, ProjectIssue[]>;
let cursor: string | null;
let raised: RaiseIssueBody[];
let raiseError: Error | null;

beforeEach(() => {
  jest.clearAllMocks();
  mockOffline.mockReturnValue(false);
  p = active();
  cursor = null;
  raised = [];
  raiseError = null;
  const overdue = issue({
    id: I2,
    title: 'Grout colour to choose',
    kind: 'issue',
    severity: 'critical',
    owner: 'homeowner',
    raised_by: 'professional',
    room: null,
    location_note: 'Bathroom floor',
    due_date: '2026-11-01',
    overdue: true,
    days_overdue: 3,
    report_photo_count: 0,
  });
  byFilter = {
    open: [issue(), overdue],
    overdue: [overdue],
    resolved: [],
  };
  mockRequest.mockImplementation((path, opts) => {
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === list && opts?.method === 'POST') {
      raised.push(opts.body as RaiseIssueBody);
      return raiseError
        ? Promise.reject(raiseError)
        : Promise.resolve(issueDetail({ title: (opts.body as RaiseIssueBody).title }));
    }
    if (path.startsWith(`${list}?`)) {
      const q = new URLSearchParams(path.split('?')[1]);
      const f = q.get('filter') ?? 'open';
      if (q.get('cursor'))
        return Promise.resolve({
          data: [issue({ id: '00000000-0000-4000-8000-00000000a503', title: 'Paint chipped' })],
          next_cursor: null,
          rooms: [KITCHEN],
        });
      return Promise.resolve({ data: byFilter[f] ?? [], next_cursor: cursor, rooms: [KITCHEN] });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async (width = 360) => {
  wrap(<IssuesScreen id={PID} />, width);
  await flush();
};
const flat = (s: unknown) => StyleSheet.flatten(s as never) as Record<string, unknown>;

describe('PR-05 snags and issues', () => {
  it('lists each snag with its place, severity and status in words, owner and due date', async () => {
    await show();
    const row = screen.getByTestId(`issue-row-${I1}`);
    expect(within(row).getByText('Shutter hinge loose')).toBeTruthy();
    expect(within(row).getByText('Snag. Kitchen')).toBeTruthy();
    expect(within(row).getByText('Major')).toBeTruthy();
    expect(within(row).getByText('Open')).toBeTruthy();
    expect(within(row).getByText('Owner: Ankit. Due 10 January 2030')).toBeTruthy();
    expect(within(row).queryByTestId('issue-overdue')).toBeNull();
    expect(mockRequest).toHaveBeenCalledWith(
      `${list}?filter=open`,
      expect.objectContaining({ screenId: 'PR-05' }),
    );
  });

  it('writes an overdue row in words and draws it with the danger token', async () => {
    await show();
    const row = screen.getByTestId(`issue-row-${I2}`);
    expect(within(row).getByText('Issue. Bathroom floor')).toBeTruthy();
    expect(within(row).getByText('Critical')).toBeTruthy();
    expect(within(row).getByText('Owner: You. Due 1 November 2026')).toBeTruthy();
    const late = within(row).getByTestId('issue-overdue');
    expect(late).toHaveTextContent('3 days overdue');
    expect(flat(late.props.style).color).toBe(color.dangerText);
    expect(flat(row.props.style).borderLeftColor).toBe(color.dangerText);
    expect(row.props.accessibilityLabel).toContain('3 days overdue');
    expect(row.props.accessibilityLabel).toContain('Severity: critical');
    expect(ISSUE.overdue(1)).toBe('1 day overdue');
  });

  it('switches filters and reads each from the server', async () => {
    await show();
    fireEvent.press(screen.getByTestId('issue-filter-overdue'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(`${list}?filter=overdue`, expect.anything());
    expect(screen.queryByTestId(`issue-row-${I1}`)).toBeNull();
    expect(screen.getByTestId(`issue-row-${I2}`)).toBeTruthy();
    fireEvent.press(screen.getByTestId('issue-filter-resolved'));
    await flush();
    expect(screen.getByText(ISSUE.emptyTitle)).toBeTruthy();
    expect(screen.getByText(ISSUE.emptyBody.resolved)).toBeTruthy();
  });

  it('shows "No snags yet" when there are none', async () => {
    byFilter.open = [];
    await show();
    expect(screen.getByText('No snags yet')).toBeTruthy();
  });

  it('opens a snag from its row', async () => {
    await show();
    fireEvent.press(screen.getByTestId(`issue-row-${I1}`));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/issues/${I1}`);
  });

  it('loads more by cursor', async () => {
    cursor = 'abc';
    await show();
    fireEvent.press(screen.getByTestId('issue-more'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(`${list}?filter=open&cursor=abc`, expect.anything());
    expect(screen.getByText('Paint chipped')).toBeTruthy();
    expect(screen.queryByTestId('issue-more')).toBeNull();
  });

  it('hides Add snag on a frozen job and says why', async () => {
    p = active({ frozen: true });
    await show();
    expect(screen.getByText(ISSUE.frozen)).toBeTruthy();
    expect(screen.queryByTestId('issue-add')).toBeNull();
  });

  it('hides Add snag on a job that is not active', async () => {
    p = active({ status: 'closed' });
    await show();
    expect(screen.getByText(ISSUE.closed)).toBeTruthy();
    expect(screen.queryByTestId('issue-add')).toBeNull();
  });

  it('keeps the list readable offline with Add snag disabled', async () => {
    mockOffline.mockReturnValue(true);
    await show();
    expect(screen.getByTestId(`issue-row-${I1}`)).toBeTruthy();
    expect(isDisabled(screen.getByTestId('issue-add'))).toBe(true);
    expect(screen.getByText(ISSUE.offline)).toBeTruthy();
  });

  it('shows not available for a stranger', async () => {
    mockRequest.mockImplementation(() => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')));
    await show();
    expect(screen.getByText(ISSUE.notFoundTitle)).toBeTruthy();
  });
});

describe('Add snag sheet', () => {
  const pickTwo = async () => {
    mockPick
      .mockResolvedValueOnce({ uri: 'file:///a.jpg', width: 10, height: 10 })
      .mockResolvedValueOnce({ uri: 'file:///b.jpg', width: 10, height: 10 });
    fireEvent.press(screen.getByTestId('snag-photos-camera'));
    await flush();
    fireEvent.press(screen.getByTestId('snag-photos-library'));
    await flush();
  };

  it('asks for a title and a photo before adding a snag', async () => {
    await show();
    fireEvent.press(screen.getByTestId('issue-add'));
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(screen.getByText(ISSUE.fieldTitleNeeded)).toBeTruthy();
    expect(screen.getByText(ISSUE.photosNeeded)).toBeTruthy();
    expect(raised).toHaveLength(0);
  });

  it('adds a snag with two photos, a room, severity, the other person as owner and the default date', async () => {
    mockUpload.mockResolvedValueOnce({ fileId: F1 }).mockResolvedValueOnce({ fileId: F2 });
    await show();
    fireEvent.press(screen.getByTestId('issue-add'));
    const sheet = screen.getByTestId('snag-sheet');
    fireEvent.changeText(within(sheet).getByTestId('snag-title'), 'Shutter hinge loose');
    fireEvent.press(within(sheet).getByTestId('snag-severity-major'));
    fireEvent.press(within(sheet).getByRole('button', { name: /^Room:/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'Kitchen' }));
    await pickTwo();
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), 'project_evidence');
    expect(raised).toEqual([
      {
        kind: 'snag',
        title: 'Shutter hinge loose',
        severity: 'major',
        owner: 'professional',
        due_date: defaultDue(),
        plan_id: KITCHEN.plan_id,
        plan_version: KITCHEN.plan_version,
        plan_room_id: KITCHEN.plan_room_id,
        file_ids: [F1, F2],
      },
    ]);
    expect(defaultDue()).toBe(addDays(todayIst(), 3));
  });

  it('shows a server rule in plain words and keeps uploaded photos for the retry', async () => {
    mockUpload.mockResolvedValueOnce({ fileId: F1 }).mockResolvedValueOnce({ fileId: F2 });
    raiseError = new ApiError('VALIDATION_FAILED', 400, 'r', {
      issues: [{ path: '$.due_date', rule: 'date_in_past' }],
    });
    await show();
    fireEvent.press(screen.getByTestId('issue-add'));
    fireEvent.changeText(screen.getByTestId('snag-title'), 'Shutter hinge loose');
    await pickTwo();
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(screen.getByTestId('snag-error')).toHaveTextContent(ISSUE.rule.date_in_past!);
    raiseError = new ApiError('BLOCKED_TEXT', 422, 'r');
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(screen.getByTestId('snag-error')).toHaveTextContent(ISSUE.blocked);
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(raised.at(-1)!.file_ids).toEqual([F1, F2]);
    raiseError = new ApiError('RATE_LIMITED', 429, 'r');
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(screen.getByTestId('snag-error')).toHaveTextContent(ISSUE.raiseLimited);
  });

  it('closes the sheet and reads the job again when it is frozen meanwhile', async () => {
    mockUpload.mockResolvedValueOnce({ fileId: F1 });
    raiseError = new ApiError('PROJECT_STATE', 409, 'r', { reason: 'frozen' });
    await show();
    fireEvent.press(screen.getByTestId('issue-add'));
    fireEvent.changeText(screen.getByTestId('snag-title'), 'Shutter hinge loose');
    mockPick.mockResolvedValueOnce({ uri: 'file:///a.jpg', width: 10, height: 10 });
    fireEvent.press(screen.getByTestId('snag-photos-camera'));
    await flush();
    p = active({ frozen: true });
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(screen.queryByTestId('snag-sheet')).toBeNull();
    expect(screen.getByText(ISSUE.frozen)).toBeTruthy();
    expect(screen.queryByTestId('issue-add')).toBeNull();
  });

  it('adds an issue without photos, owned by me, with a typed place when there are no rooms', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === list && opts?.method === 'POST') {
        raised.push(opts.body as RaiseIssueBody);
        return Promise.resolve(issueDetail({ kind: 'issue' }));
      }
      if (path.startsWith(`${list}?`))
        return Promise.resolve({ data: [], next_cursor: null, rooms: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    await show();
    fireEvent.press(screen.getByTestId('issue-add'));
    fireEvent.press(screen.getByTestId('snag-kind-issue'));
    fireEvent.changeText(screen.getByTestId('snag-title'), 'Choose grout colour');
    fireEvent.press(screen.getByTestId('snag-owner-homeowner'));
    fireEvent.changeText(screen.getByTestId('snag-place'), 'Bathroom floor');
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    expect(raised[0]).toMatchObject({
      kind: 'issue',
      owner: 'homeowner',
      location_note: 'Bathroom floor',
      file_ids: [],
    });
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe('PR-01 entry points', () => {
  const home = (issues: ProjectIssue[]) =>
    mockRequest.mockImplementation((path) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === `/projects/${PID}/estimates`)
        return Promise.resolve({ data: [p.current_estimate] });
      if (path === '/design/projects') return Promise.resolve({ items: [] });
      if (path === `${list}?filter=open`)
        return Promise.resolve({ data: issues, next_cursor: null, rooms: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });

  it('opens the snag list from the project once the job is active', async () => {
    home([]);
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByTestId('issues-row'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/issues`);
    expect(screen.queryByTestId('needs-snag')).toBeNull();
  });

  it('says "A snag to check" when the other side marked one fixed', async () => {
    home([issue({ status: 'fixed', fixed_by: 'professional' })]);
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    expect(screen.getByTestId('needs-snag')).toBeTruthy();
    expect(screen.getByText(ISSUE.needsTitle)).toBeTruthy();
  });

  it('does not ask the one who fixed it', async () => {
    p = active({ my_side: 'professional' });
    home([issue({ status: 'fixed', fixed_by: 'professional' })]);
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    expect(screen.queryByTestId('needs-snag')).toBeNull();
  });
});
