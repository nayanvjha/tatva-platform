import { fireEvent, screen, within } from '@testing-library/react-native';
import type { EstimateSummary, Project } from '@tatva/contracts';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { DESIGN, BOARD, LATER, NINTH, PID, estimate, project, summaryOf } from './fixtures';
import { ProjectHomeScreen } from './ProjectHomeScreen';
import { flush, wrap } from './testing';

/** PR1.3 PR-01 Project home: every frame on the sheet, both seats. The API is mocked by path. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

let current: Project;
let versions: EstimateSummary[];
function serve(p: Project, list: EstimateSummary[] = [summaryOf(estimate())]) {
  current = p;
  versions = list;
}

beforeEach(() => {
  jest.clearAllMocks();
  serve(project());
  mockRequest.mockImplementation((path, opts) => {
    if (path === `/projects/${PID}` && !opts?.method) return Promise.resolve(current);
    if (path === `/projects/${PID}/estimates`) return Promise.resolve({ data: versions });
    if (path === '/design/projects')
      return Promise.resolve({
        items: [{ id: DESIGN, title: 'Living room', version: 3 }],
      });
    if (path.startsWith('/shared-boards/')) return Promise.resolve({ name: 'Warm wood kitchen' });
    if (path === `/projects/${PID}/cancel`)
      return Promise.resolve({ ...current, status: 'cancelled', cancelled_at: NINTH });
    if (path === `/projects/${PID}/design`)
      return Promise.resolve({ ...current, design: { design_project_id: DESIGN, version: 3 } });
    if (path === `/projects/${PID}/nudge`) return Promise.resolve(undefined);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async () => {
  wrap(<ProjectHomeScreen id={PID} />);
  await flush();
};

describe('PR-01 project home (homeowner)', () => {
  it('Proposed: pill, the Needs you strip opening the estimate, tabs Estimate and Files only', async () => {
    await show();
    expect(screen.getByText('Kitchen and living room')).toBeTruthy();
    expect(screen.getByText('With Ankit Mehra')).toBeTruthy();
    expect(screen.getAllByText('Estimate to review').length).toBeGreaterThan(0);
    expect(screen.getByText('Proposed 6 Nov')).toBeTruthy();
    expect(screen.getByText('Version 1 from Ankit, sent 6 Nov.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Estimate' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Files' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Milestones' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Issues' })).toBeNull();
    expect(screen.getByText('Sent 6 Nov. 6 lines')).toBeTruthy();
    expect(screen.getByText('Link one of your designs')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Review estimate' }));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/estimate/1`);
  });

  it('Active: agreed caption, the linked design and the shared board', async () => {
    const e = estimate({ status: 'accepted', decided_at: LATER });
    serve(
      project({
        status: 'active',
        needs_me: [],
        accepted_estimate_version: 1,
        accepted_at: LATER,
        current_estimate: summaryOf(e),
        design: { design_project_id: DESIGN, version: 3 },
        board_id: BOARD,
      }),
      [summaryOf(e)],
    );
    await show();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Agreed 7 Nov')).toBeTruthy();
    expect(screen.getByText('Agreed amount. Accepted by you on 7 Nov')).toBeTruthy();
    expect(screen.getByText('Design: Living room, version 3')).toBeTruthy();
    expect(screen.getByText('Board: Warm wood kitchen')).toBeTruthy();
    expect(screen.queryByTestId('needs-you')).toBeNull();
  });

  it('Change waiting: the warning strip, version 2 waiting and version 1 still the agreed amount', async () => {
    const v1 = estimate({ status: 'accepted', decided_at: LATER });
    const v2 = estimate({ version: 2, sent_at: NINTH, total_paise: 12_982_400 });
    serve(
      project({
        status: 'active',
        needs_me: ['review_change'],
        accepted_estimate_version: 1,
        accepted_at: LATER,
        current_estimate: summaryOf(v2),
      }),
      [summaryOf(v1), summaryOf(v2)],
    );
    await show();
    expect(screen.getByText('Ankit changed the estimate')).toBeTruthy();
    expect(screen.getByText('New total ₹1,29,824. Nothing changes until you accept.')).toBeTruthy();
    expect(screen.getByText('Sent 9 Nov. Waiting for you')).toBeTruthy();
    expect(screen.getByText('Agreed amount. Accepted 7 Nov')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See the changes' }));
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/changes/2`);
  });

  it('Files, empty: photos arrive with milestones', async () => {
    await show();
    fireEvent.press(screen.getByRole('tab', { name: 'Files' }));
    expect(screen.getByText('No files yet')).toBeTruthy();
    expect(screen.getByText('Photos from site arrive here with milestones.')).toBeTruthy();
  });

  it('Cancel sheet: an active project needs a reason, then cancels with it', async () => {
    serve(
      project({ status: 'active', needs_me: [], accepted_estimate_version: 1, accepted_at: LATER }),
    );
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    fireEvent.press(screen.getByText('Cancel project'));
    expect(screen.getByText('Cancel this project?')).toBeTruthy();
    expect(
      screen.getByText('Ankit will be told. The project and its estimates stay in your records.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('cancel-confirm'));
    await flush();
    expect(screen.getByText('Write at least 5 characters.')).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith(`/projects/${PID}/cancel`, expect.anything());
    fireEvent.changeText(
      screen.getByTestId('cancel-reason'),
      'We have decided to wait until March',
    );
    fireEvent.press(screen.getByTestId('cancel-confirm'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/cancel`,
      expect.objectContaining({ body: { reason: 'We have decided to wait until March' } }),
    );
  });

  it('Cancelled: read only, the reason shown, no overflow', async () => {
    serve(
      project({
        status: 'cancelled',
        needs_me: [],
        cancelled_at: '2026-11-12T06:00:00.000Z',
        cancel_code: 'by_homeowner',
        cancel_reason: 'We have decided to wait until March.',
      }),
    );
    await show();
    expect(screen.getByText('Cancelled by you on 12 Nov')).toBeTruthy();
    expect(screen.getByText('Reason: We have decided to wait until March.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });

  it('Cancelled when the professional left: "Account closed"', async () => {
    serve(
      project({
        status: 'cancelled',
        needs_me: [],
        cancelled_at: NINTH,
        cancel_code: 'account_closed',
      }),
    );
    await show();
    expect(screen.getByText('Reason: Account closed')).toBeTruthy();
  });

  it('Not found: strangers and a switched-off feature both see "not available"', async () => {
    mockRequest.mockImplementation(() => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')));
    await show();
    expect(screen.getByText('This project is not available')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Go to Messages' }));
    expect(router.replace).toHaveBeenCalledWith('/messages');
  });

  it('Failed (offline before anything loaded): try again', async () => {
    mockRequest.mockImplementation(() => Promise.reject(new Error('down')));
    await show();
    expect(screen.getByText('The project could not load')).toBeTruthy();
  });

  it('Link a design: the homeowner picks one of their designs', async () => {
    await show();
    fireEvent.press(screen.getByText('Link one of your designs'));
    const sheet = screen.getByTestId('design-sheet');
    fireEvent.press(within(sheet).getByText('Living room'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/design`,
      expect.objectContaining({ method: 'PUT', body: { design_project_id: DESIGN } }),
    );
  });

  it('A blocked pair: readable, with the banner and no actions', async () => {
    serve(project({ frozen: true, needs_me: [] }));
    await show();
    expect(screen.getByText('You can no longer make changes here')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });
});

describe('PR-01 project home (professional)', () => {
  it('a new project: "Write the estimate" opens the editor', async () => {
    const d = estimate({ status: 'draft', sent_at: null, lines: [] });
    serve(
      project({
        my_side: 'professional',
        professional_name: null,
        needs_me: ['send_estimate'],
        current_estimate: summaryOf(d),
      }),
      [summaryOf(d)],
    );
    await show();
    expect(screen.getByText('For Priya Sharma')).toBeTruthy();
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(screen.getAllByText('Write the estimate').length).toBeGreaterThan(0);
    fireEvent.press(screen.getAllByRole('button', { name: 'Write estimate' })[0]!);
    expect(router.push).toHaveBeenCalledWith(`/record/${PID}/edit`);
  });

  it('waiting for the client: the pill and a reminder', async () => {
    serve(project({ my_side: 'professional', needs_me: [] }));
    await show();
    expect(screen.getByText('Waiting for Priya')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remind Priya' }));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(`/projects/${PID}/nudge`, expect.anything());
  });
});
