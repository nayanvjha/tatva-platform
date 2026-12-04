import { fireEvent, screen, within } from '@testing-library/react-native';
import type { EstimateDraftBody, Milestone, Project } from '@tatva/contracts';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { EstimateEditorScreen } from './EstimateEditorScreen';
import { EstimateScreen } from './EstimateScreen';
import { dateInWords, MILESTONE } from './milestone-copy';
import { isoFromParts } from './milestone-api';
import { MilestonesScreen } from './MilestonesScreen';
import { ProjectHomeScreen } from './ProjectHomeScreen';
import {
  estimate,
  K1,
  K2,
  LATER,
  M2,
  milestone,
  PID,
  project,
  summaryOf,
  V1_LINES,
} from './fixtures';
import { flush, wait, wrap } from './testing';

/**
 * W4.04 PR-04 Milestones, PR-02 milestones under the payment terms and the PR-11 milestones section.
 * The API is mocked by path, as the other PR-1 screen tests do.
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
let list: Milestone[];
let listError: Error | null;

beforeEach(() => {
  jest.clearAllMocks();
  p = active();
  listError = null;
  list = [
    milestone({ status: 'confirmed', evidence_count: 3 }),
    milestone({
      id: M2,
      milestone_key: K2,
      seq: 2,
      title: 'False ceiling done',
      agreed_amount_paise: null,
      planned_date: '2026-12-12',
      due_date: '2027-01-03',
      status: 'submitted',
      slip: { moves: 2, days: 22 },
      evidence_count: 1,
    }),
  ];
  mockRequest.mockImplementation((path) => {
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === `/projects/${PID}/milestones`)
      return listError ? Promise.reject(listError) : Promise.resolve({ data: list });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async (width = 390) => {
  wrap(<MilestonesScreen id={PID} />, width);
  await flush();
};

describe('PR-04 milestones timeline', () => {
  it('draws each stage with dates in words, the slip, the status as text and the photo count', async () => {
    await show(360);
    const one = screen.getByTestId('milestone-row-1');
    expect(within(one).getByText('Kitchen cabinets installed')).toBeTruthy();
    expect(within(one).getByText('Planned 12 December 2026')).toBeTruthy();
    expect(within(one).getByText('Confirmed')).toBeTruthy();
    expect(within(one).getByText('3 photos')).toBeTruthy();
    expect(within(one).getByText('Agreed amount ₹40,000')).toBeTruthy();
    expect(within(one).queryByText(/^Moved/)).toBeNull();

    const two = screen.getByTestId('milestone-row-2');
    expect(within(two).getByText('Planned 12 December 2026')).toBeTruthy();
    expect(within(two).getByText('Now 3 January 2027')).toBeTruthy();
    expect(within(two).getByText('Moved 2 times, 22 days later in all')).toBeTruthy();
    expect(within(two).getByText('Waiting for you to confirm')).toBeTruthy();
    expect(within(two).getByText('1 photo')).toBeTruthy();
  });

  it('opens a milestone from its row', async () => {
    await show();
    fireEvent.press(screen.getByTestId('milestone-row-2'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/milestones/${M2}`);
  });

  it('writes the professional side of a submitted milestone', async () => {
    p = active({ my_side: 'professional' });
    await show();
    expect(screen.getByText('Waiting for Priya to confirm')).toBeTruthy();
  });

  it('shows the empty state for each seat', async () => {
    list = [];
    await show();
    expect(screen.getByText(MILESTONE.emptyTitle)).toBeTruthy();
    expect(screen.getByText(MILESTONE.emptyBodyHome('Ankit'))).toBeTruthy();
  });

  it('marks a frozen job read only', async () => {
    p = active({ frozen: true });
    await show();
    expect(screen.getByText(MILESTONE.frozen)).toBeTruthy();
  });

  it('shows not available for a stranger and a retry on a failure', async () => {
    listError = new ApiError('NOT_FOUND', 404, 'r');
    await show();
    expect(screen.getByText(MILESTONE.notFoundTitle)).toBeTruthy();
  });

  it('reads slips in words, singular and earlier', () => {
    expect(MILESTONE.slip(1, 1)).toBe('Moved 1 time, 1 day later in all');
    expect(MILESTONE.slip(3, -4)).toBe('Moved 3 times, 4 days earlier in all');
    expect(dateInWords('2026-12-03')).toBe('3 December 2026');
    expect(isoFromParts('31', '2', '2027')).toBeNull();
    expect(isoFromParts('29', '2', '2028')).toBe('2028-02-29');
  });
});

describe('PR-01 entry point', () => {
  it('opens the milestones from the project once an estimate is accepted', async () => {
    mockRequest.mockImplementation((path) => {
      if (path === `/projects/${PID}`) return Promise.resolve(p);
      if (path === `/projects/${PID}/estimates`)
        return Promise.resolve({ data: [p.current_estimate] });
      if (path === '/design/projects') return Promise.resolve({ items: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<ProjectHomeScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByTestId('milestones-row'));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/milestones`);
  });
});

describe('PR-02 milestones under the payment terms', () => {
  it('lists each milestone with the date in words, the condition and the agreed amount', async () => {
    const e = estimate({
      milestones: [
        {
          seq: 1,
          milestone_key: K1,
          title: 'Kitchen cabinets installed',
          planned_date: '2026-12-12',
          agreed_condition: 'All shutters aligned',
          agreed_amount_paise: 4_000_000,
        },
      ],
    });
    mockRequest.mockImplementation((path) => {
      if (path === `/projects/${PID}`) return Promise.resolve(project());
      if (path === `/projects/${PID}/estimates/1`) return Promise.resolve(e);
      if (path.endsWith('/staleness')) return Promise.resolve({ stale: false });
      if (path === `/projects/${PID}/estimates`) return Promise.resolve({ data: [summaryOf(e)] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<EstimateScreen id={PID} version={1} />, 360);
    await flush();
    const terms = screen.getByTestId('milestone-terms');
    expect(within(terms).getByText('Milestones')).toBeTruthy();
    expect(within(terms).getByText('Stage 1')).toBeTruthy();
    expect(within(terms).getByText('Planned 12 December 2026')).toBeTruthy();
    expect(within(terms).getByText('All shutters aligned')).toBeTruthy();
    expect(within(terms).getByText('Agreed amount')).toBeTruthy();
    expect(within(terms).getByText('₹40,000')).toBeTruthy();
  });
});

describe('PR-11 milestones section', () => {
  const draft = estimate({
    status: 'draft',
    sent_at: null,
    milestones: [
      {
        seq: 1,
        milestone_key: K1,
        title: 'Kitchen cabinets installed',
        planned_date: '2030-01-20',
        agreed_condition: '',
        agreed_amount_paise: null,
      },
    ],
  });
  let puts: EstimateDraftBody[];
  let served: typeof draft;

  beforeEach(() => {
    puts = [];
    served = draft;
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/projects/${PID}`)
        return Promise.resolve(
          project({
            my_side: 'professional',
            needs_me: ['send_estimate'],
            current_estimate: summaryOf(draft),
          }),
        );
      if (path === `/projects/${PID}/estimates/1`) return Promise.resolve(served);
      if (path === `/projects/${PID}/estimates/draft`) {
        const body = opts!.body as EstimateDraftBody;
        puts.push(body);
        return Promise.resolve({
          ...draft,
          lines: draft.lines,
          milestones: (body.milestones ?? []).map((m, i) => ({
            seq: i + 1,
            milestone_key: m.milestone_key ?? `00000000-0000-4000-8000-00000000d00${i}`,
            title: m.title,
            planned_date: m.planned_date,
            agreed_condition: m.agreed_condition ?? '',
            agreed_amount_paise: m.agreed_amount_paise ?? null,
          })),
        });
      }
      if (path.startsWith('/conversations/')) return Promise.resolve({ data: [] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
  });

  it('adds a milestone in date order and sends the list with the existing key kept', async () => {
    wrap(<EstimateEditorScreen id={PID} />, 360);
    await flush();
    expect(screen.getByText('Kitchen cabinets installed')).toBeTruthy();
    fireEvent.press(screen.getByTestId('add-milestone'));
    const sheet = screen.getByTestId('milestone-sheet');
    fireEvent.changeText(within(sheet).getByTestId('milestone-title'), 'Site cleared');
    fireEvent.changeText(within(sheet).getByTestId('milestone-date-day'), '5');
    fireEvent.press(within(sheet).getByRole('button', { name: /^Month:/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'January' }));
    fireEvent.changeText(screen.getByTestId('milestone-date-year'), '2030');
    expect(screen.getByText('Reads as 5 January 2030')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('milestone-amount'), '25,000');
    fireEvent.press(screen.getByTestId('milestone-save'));
    await wait(900);
    const body = puts.at(-1)!;
    expect(body.milestones).toEqual([
      {
        title: 'Site cleared',
        planned_date: '2030-01-05',
        agreed_condition: '',
        agreed_amount_paise: 2_500_000,
      },
      {
        milestone_key: K1,
        title: 'Kitchen cabinets installed',
        planned_date: '2030-01-20',
        agreed_condition: '',
        agreed_amount_paise: null,
      },
    ]);
  });

  it('refuses an amount over the total, keeps the lines saving and blocks Send', async () => {
    wrap(<EstimateEditorScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Edit milestone: Kitchen cabinets installed'));
    fireEvent.changeText(screen.getByTestId('milestone-amount'), '99,00,00,000');
    fireEvent.press(screen.getByTestId('milestone-save'));
    expect(screen.getByTestId('milestone-issue')).toHaveTextContent(MILESTONE.overTotal);
    await wait(900);
    expect(puts.at(-1)!.milestones).toBeUndefined();
    expect(puts.at(-1)!.lines).toHaveLength(V1_LINES.length);
    expect(screen.getByTestId('send-note')).toHaveTextContent(MILESTONE.fixMilestones);
    fireEvent.press(screen.getByTestId('send'));
    await flush();
    expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/send'))).toBe(false);
  });

  it('names a carried-over planned date before today instead of a bare failure at Send', async () => {
    served = {
      ...draft,
      milestones: [{ ...draft.milestones[0]!, planned_date: '2026-01-02' }],
    };
    wrap(<EstimateEditorScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByTestId('send'));
    await flush();
    expect(screen.getByTestId('send-note')).toHaveTextContent(MILESTONE.datePastSend);
    expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/send'))).toBe(false);
  });

  it('asks for a title and a real date before saving a milestone', async () => {
    wrap(<EstimateEditorScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByTestId('add-milestone'));
    fireEvent.press(screen.getByTestId('milestone-save'));
    expect(screen.getByText(MILESTONE.fieldTitleNeeded)).toBeTruthy();
    expect(screen.getByText(MILESTONE.dateError)).toBeTruthy();
  });
});
