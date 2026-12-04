import { fireEvent, screen, within } from '@testing-library/react-native';
import type { IssueDetail, MilestoneDetail, Project } from '@tatva/contracts';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import {
  estimate,
  I1,
  issueDetail,
  KITCHEN,
  LATER,
  M1,
  milestoneDetail,
  PID,
  project,
  summaryOf,
} from './fixtures';
import { ISSUE } from './issue-copy';
import { IssueDetailScreen } from './IssueDetailScreen';
import { MilestoneDetailScreen } from './MilestoneDetailScreen';
import { flush, wrap } from './testing';

/**
 * W4.01 PR-05a one snag: the owner sees Start and Mark fixed; the side that did not fix sees Accept
 * and Reopen; the fixer never sees Accept; a frozen job shows no actions. Photos are a two-column
 * grid labelled "Snag photo n of m", report then fix; the history is in words with the reopen
 * reason. Plus the PR-04a "Raise an issue" entry. The API, the picker and the upload are mocked.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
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

const FILE = '00000000-0000-4000-8000-00000000f0f0';
const base = `/projects/${PID}/issues/${I1}`;

const active = (over: Partial<Project> = {}) =>
  project({
    status: 'active',
    needs_me: [],
    accepted_estimate_version: 1,
    accepted_at: LATER,
    current_estimate: summaryOf(estimate({ status: 'accepted', decided_at: LATER })),
    ...over,
  });
const pro = (over: Partial<Project> = {}) => active({ my_side: 'professional', ...over });

const photo = (n: number, role: 'report' | 'fix', caption: string | null = null) => ({
  id: `00000000-0000-4000-8000-0000000e00${n}0`,
  file_id: `00000000-0000-4000-8000-0000000e10${n}0`,
  caption,
  role,
  added_by: role === 'report' ? ('homeowner' as const) : ('professional' as const),
  thumb_path: `/files/${n}/thumb?sig=1`,
  display_path: `/files/${n}/display?sig=1`,
  created_at: LATER,
});

let p: Project;
let i: IssueDetail;
let answer: (path: string, opts?: Opts) => Promise<unknown> | null;

beforeEach(() => {
  jest.clearAllMocks();
  p = pro();
  i = issueDetail({
    photos: [photo(1, 'report', 'Hinge hanging'), photo(2, 'report')],
    history: [
      {
        kind: 'issue_raised',
        from: null,
        to: 'open',
        by: 'homeowner',
        reason: null,
        created_at: LATER,
      },
    ],
  });
  answer = () => null;
  mockRequest.mockImplementation((path, opts) => {
    const own = answer(path, opts);
    if (own) return own;
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === base && !opts?.method) return Promise.resolve(i);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async () => {
  wrap(<IssueDetailScreen id={PID} issueId={I1} />, 360);
  await flush();
};
const calls = (suffix: string) =>
  mockRequest.mock.calls.filter(([path, o]) => path.endsWith(suffix) && o?.method === 'POST');

describe('PR-05a snag facts', () => {
  it('shows the severity, status, owner, due date, place, details, photos and history in words', async () => {
    p = active();
    await show();
    expect(screen.getByText('Shutter hinge loose')).toBeTruthy();
    expect(screen.getByText('Major')).toBeTruthy();
    expect(screen.getByText('Open')).toBeTruthy();
    expect(screen.getByText('Owner: Ankit')).toBeTruthy();
    expect(screen.getByText('Due 10 January 2030')).toBeTruthy();
    expect(screen.getByText('Kitchen')).toBeTruthy();
    expect(
      screen.getByText('The left shutter of the sink cabinet drops when opened.'),
    ).toBeTruthy();
    const grid = screen.getByTestId('issue-photos-report');
    expect(within(grid).getByLabelText('Hinge hanging')).toBeTruthy();
    expect(within(grid).getByLabelText('Snag photo 2 of 2')).toBeTruthy();
    expect(screen.getByText('You added it')).toBeTruthy();
  });

  it('lists fix photos after the report photos and reads the reopen reason', async () => {
    p = active();
    i = issueDetail({
      status: 'fixed',
      fixed_by: 'professional',
      resolution_note: 'Hinge replaced',
      reopen_count: 1,
      photos: [photo(1, 'report'), photo(2, 'fix')],
      history: [
        {
          kind: 'issue_reopened',
          from: 'fixed',
          to: 'reopened',
          by: 'homeowner',
          reason: 'Still loose',
          created_at: LATER,
        },
      ],
    });
    await show();
    expect(
      within(screen.getByTestId('issue-photos-fix')).getByLabelText('Snag photo 2 of 2'),
    ).toBeTruthy();
    expect(screen.getByText('Hinge replaced')).toBeTruthy();
    expect(screen.getByText('You reopened it: Still loose')).toBeTruthy();
  });

  it('says how many days overdue in words', async () => {
    i = issueDetail({ overdue: true, days_overdue: 4, due_date: '2026-11-01' });
    await show();
    expect(screen.getByTestId('issue-overdue')).toHaveTextContent('4 days overdue');
  });
});

describe('PR-05a actions by side', () => {
  it('the owner sees Start on an open snag, and Start moves it on', async () => {
    answer = (path, opts) =>
      path === `${base}/start` && opts?.method === 'POST'
        ? Promise.resolve({ ...i, status: 'in_progress' })
        : null;
    await show();
    expect(screen.queryByTestId('issue-fix')).toBeNull();
    expect(screen.queryByTestId('issue-accept')).toBeNull();
    expect(screen.queryByTestId('issue-reopen')).toBeNull();
    fireEvent.press(screen.getByTestId('issue-start'));
    await flush();
    expect(calls('/start')).toHaveLength(1);
    expect(screen.getByTestId('issue-fix')).toBeTruthy();
  });

  it('the owner marks a snag fixed only with a fix photo, sent with the note', async () => {
    i = { ...i, status: 'in_progress' };
    mockUpload.mockResolvedValue({ fileId: FILE });
    answer = (path, opts) =>
      path === `${base}/fix` && opts?.method === 'POST'
        ? Promise.resolve({ ...i, status: 'fixed', fixed_by: 'professional' })
        : null;
    await show();
    expect(screen.queryByTestId('issue-start')).toBeNull();
    fireEvent.press(screen.getByTestId('issue-fix'));
    fireEvent.press(screen.getByTestId('fix-go'));
    await flush();
    expect(screen.getByText(ISSUE.fixPhotosNeeded)).toBeTruthy();
    expect(calls('/fix')).toHaveLength(0);
    mockPick.mockResolvedValueOnce({ uri: 'file:///fix.jpg', width: 10, height: 10 });
    fireEvent.press(screen.getByTestId('fix-photos-camera'));
    await flush();
    fireEvent.changeText(screen.getByTestId('fix-note'), 'Hinge replaced');
    fireEvent.press(screen.getByTestId('fix-go'));
    await flush();
    expect(mockUpload).toHaveBeenCalledWith(expect.anything(), 'project_evidence');
    expect(calls('/fix')[0]![1]!.body).toEqual({
      resolution_note: 'Hinge replaced',
      file_ids: [FILE],
    });
    expect(screen.getByTestId('issue-remind')).toBeTruthy();
  });

  it('a fix-photo rule from the server is a plain line in the sheet', async () => {
    i = { ...i, status: 'in_progress', kind: 'issue' };
    answer = (path) =>
      path === `${base}/fix`
        ? Promise.reject(
            new ApiError('VALIDATION_FAILED', 400, 'r', {
              issues: [{ path: '$.file_ids', rule: 'fix_photo_required' }],
            }),
          )
        : null;
    await show();
    fireEvent.press(screen.getByTestId('issue-fix'));
    fireEvent.press(screen.getByTestId('fix-go'));
    await flush();
    expect(screen.getByTestId('sheet-error')).toHaveTextContent(ISSUE.rule.fix_photo_required!);
  });

  it('the other side sees Accept and Reopen on a fixed snag, not Start or Mark fixed', async () => {
    p = active();
    i = { ...i, status: 'fixed', fixed_by: 'professional' };
    answer = (path, opts) =>
      path === `${base}/accept` && opts?.method === 'POST'
        ? Promise.resolve({ ...i, status: 'accepted' })
        : null;
    await show();
    expect(screen.queryByTestId('issue-start')).toBeNull();
    expect(screen.queryByTestId('issue-fix')).toBeNull();
    expect(screen.getByTestId('issue-reopen')).toBeTruthy();
    fireEvent.press(screen.getByTestId('issue-accept'));
    fireEvent.press(screen.getByTestId('accept-go'));
    await flush();
    expect(calls('/accept')).toHaveLength(1);
    expect(screen.getAllByText('Fix accepted').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('issue-accept')).toBeNull();
  });

  it('reopens with a reason of at least 5 characters', async () => {
    p = active();
    i = { ...i, status: 'fixed', fixed_by: 'professional' };
    answer = (path, opts) =>
      path === `${base}/reopen` && opts?.method === 'POST'
        ? Promise.resolve({ ...i, status: 'reopened', reopen_count: 1 })
        : null;
    await show();
    fireEvent.press(screen.getByTestId('issue-reopen'));
    fireEvent.changeText(screen.getByTestId('reopen-reason'), 'No');
    fireEvent.press(screen.getByTestId('reopen-go'));
    expect(screen.getByText(ISSUE.reasonShort)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('reopen-reason'), 'Still loose');
    fireEvent.press(screen.getByTestId('reopen-go'));
    await flush();
    expect(calls('/reopen')[0]![1]!.body).toEqual({ reason: 'Still loose' });
  });

  it('the one who fixed it does not see Accept or Reopen, and may remind', async () => {
    i = { ...i, status: 'fixed', fixed_by: 'professional' };
    answer = (path) =>
      path === `/projects/${PID}/nudge`
        ? Promise.reject(new ApiError('RATE_LIMITED', 429, 'r'))
        : null;
    await show();
    expect(screen.queryByTestId('issue-accept')).toBeNull();
    expect(screen.queryByTestId('issue-reopen')).toBeNull();
    fireEvent.press(screen.getByTestId('issue-remind'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/nudge`,
      expect.objectContaining({ body: { issue_id: I1 } }),
    );
    expect(screen.getByTestId('issue-notice')).toHaveTextContent(ISSUE.rateLimited);
  });

  it('the raiser edits an open snag and sends only what changed', async () => {
    p = active();
    answer = (path, opts) =>
      path === base && opts?.method === 'PATCH'
        ? Promise.resolve({ ...i, severity: 'critical' })
        : null;
    await show();
    fireEvent.press(screen.getByTestId('issue-edit'));
    fireEvent.press(screen.getByTestId('edit-severity-critical'));
    fireEvent.press(screen.getByTestId('edit-go'));
    await flush();
    const patch = mockRequest.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch![1]!.body).toEqual({ severity: 'critical' });
  });

  it('a frozen job shows the banner and no actions', async () => {
    p = active({ frozen: true });
    i = { ...i, status: 'fixed', fixed_by: 'professional' };
    await show();
    expect(screen.getByText(ISSUE.frozen)).toBeTruthy();
    expect(screen.queryByTestId('issue-actions')).toBeNull();
  });

  it('a state change meanwhile reads the page again with a plain line', async () => {
    answer = (path) =>
      path === `${base}/start` ? Promise.reject(new ApiError('PROJECT_STATE', 409, 'r')) : null;
    await show();
    fireEvent.press(screen.getByTestId('issue-start'));
    await flush();
    expect(screen.getByTestId('issue-notice')).toHaveTextContent(ISSUE.stateChanged);
  });
});

describe('PR-04a raise an issue on a milestone', () => {
  let m: MilestoneDetail;
  const mbase = `/projects/${PID}/milestones/${M1}`;
  beforeEach(() => {
    p = active();
    m = milestoneDetail({ status: 'submitted', submitted_at: LATER });
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === mbase) return Promise.resolve(m);
      if (path === `/projects/${PID}/issues` && !opts?.method)
        return Promise.resolve({ data: [], next_cursor: null, rooms: [KITCHEN] });
      if (path === `/projects/${PID}/issues` && opts?.method === 'POST')
        return Promise.resolve(issueDetail({ kind: 'issue', milestone_id: M1 }));
      return Promise.reject(new Error(`unexpected ${path}`));
    });
  });

  it('opens the sheet with the milestone id and sends it', async () => {
    wrap(<MilestoneDetailScreen id={PID} mid={M1} />, 360);
    await flush();
    fireEvent.press(screen.getByTestId('milestone-raise-issue'));
    await flush();
    fireEvent.changeText(screen.getByTestId('snag-title'), 'Shutters not aligned');
    fireEvent.press(screen.getByTestId('snag-send'));
    await flush();
    const post = mockRequest.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(post![1]!.body).toMatchObject({
      kind: 'issue',
      milestone_id: M1,
      title: 'Shutters not aligned',
      owner: 'professional',
    });
  });

  it('says an issue is open and offers no Confirm while it is', async () => {
    m = milestoneDetail({ status: 'issue_raised', submitted_at: LATER });
    wrap(<MilestoneDetailScreen id={PID} mid={M1} />, 360);
    await flush();
    expect(screen.getByText(ISSUE.milestoneOpenIssue)).toBeTruthy();
    expect(screen.queryByTestId('milestone-confirm')).toBeNull();
    expect(screen.queryByTestId('milestone-raise-issue')).toBeNull();
  });
});
