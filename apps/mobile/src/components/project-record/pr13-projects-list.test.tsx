import { screen, within, fireEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { summary } from './fixtures';
import { ProjectsListScreen, ProProjectsSection } from './ProjectsList';
import { flush, wrap } from './testing';

/** PR1.3 PR-13 Projects (professional): by status, empty, loading; and the Home section. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const id = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
const pro = { my_side: 'professional' as const };
const ROWS = [
  summary({
    ...pro,
    id: id(1),
    title: 'Bedroom wardrobes',
    counterpart_name: 'Rahul Verma',
    needs_me: ['send_estimate'],
  }),
  summary({
    ...pro,
    id: id(2),
    counterpart_name: 'Priya Sharma',
    current_version: 2,
    needs_me: [],
  }),
  summary({
    ...pro,
    id: id(3),
    title: '3BHK full home',
    counterpart_name: 'Sanjana Iyer',
    status: 'active',
    needs_me: [],
    current_total_paise: 64_000_000,
  }),
  summary({
    ...pro,
    id: id(4),
    title: 'Pooja room',
    counterpart_name: 'Meera Pillai',
    status: 'cancelled',
    needs_me: [],
    updated_at: '2026-10-02T06:00:00.000Z',
  }),
  // W4.03: a job closed by the homeowner's acceptance sits in its own Closed group.
  summary({
    ...pro,
    id: id(5),
    title: 'Kitchen and living room',
    counterpart_name: 'Priya Kapoor',
    status: 'closed',
    needs_me: [],
    updated_at: '2026-11-28T06:00:00.000Z',
  }),
];

beforeEach(() => jest.clearAllMocks());

describe('PR-13 projects list', () => {
  it('By status: groups in order, empty groups left out, a row per project', async () => {
    mockRequest.mockResolvedValue({ data: ROWS, next_cursor: null });
    wrap(<ProjectsListScreen seat="professional" />);
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      '/projects?limit=20',
      expect.objectContaining({ screenId: 'PR-13' }),
    );
    const needs = screen.getByTestId('group-needs');
    expect(within(needs).getByText('Bedroom wardrobes')).toBeTruthy();
    expect(within(needs).getByText('Rahul Verma. Send the estimate')).toBeTruthy();
    const waiting = screen.getByTestId('group-waiting');
    expect(within(waiting).getByText('Priya Sharma. Version 2 sent')).toBeTruthy();
    expect(within(waiting).getByText('Waiting for Priya')).toBeTruthy();
    expect(
      within(screen.getByTestId('group-active')).getByText(
        'Sanjana Iyer. Estimate total ₹6,40,000',
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('group-cancelled')).getByText('Meera Pillai. Cancelled 2 Oct'),
    ).toBeTruthy();
    const closed = screen.getByTestId('group-closed');
    expect(within(closed).getAllByText('Closed').length).toBeGreaterThan(0);
    expect(within(closed).getByText('Priya Kapoor. Closed 28 Nov')).toBeTruthy();
    expect(within(closed).queryByText('Pooja room')).toBeNull();
    fireEvent.press(within(needs).getByTestId('project-row'));
    expect(router.push).toHaveBeenCalledWith(`/record/${id(1)}`);
  });

  it('Empty: how to start one', async () => {
    mockRequest.mockResolvedValue({ data: [], next_cursor: null });
    wrap(<ProjectsListScreen seat="professional" />);
    await flush();
    expect(screen.getByText('No projects yet')).toBeTruthy();
    expect(
      screen.getByText('Start one from a conversation: open Tools and choose Start a project.'),
    ).toBeTruthy();
  });

  it('Loading: three skeleton rows', () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    wrap(<ProjectsListScreen seat="professional" />);
    expect(screen.getAllByTestId('project-row-skeleton')).toHaveLength(3);
  });

  it('Switched off: the list says so instead of failing', async () => {
    mockRequest.mockRejectedValue(new ApiError('NOT_FOUND', 404, 'r'));
    wrap(<ProjectsListScreen seat="professional" />);
    await flush();
    expect(screen.getByText('Projects are not available yet')).toBeTruthy();
  });

  it('the Home section: grouped rows and "See all projects"', () => {
    wrap(<ProProjectsSection load={{ kind: 'ready', data: ROWS, more: false }} />);
    expect(screen.getByText('Projects')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See all projects' }));
    expect(router.push).toHaveBeenCalledWith('/pro/records');
  });

  it('the Home section is hidden while loading, off, failed or empty', () => {
    for (const load of [
      { kind: 'loading' as const },
      { kind: 'off' as const },
      { kind: 'failed' as const, offline: false },
      { kind: 'ready' as const, data: [], more: false },
    ]) {
      const { unmount } = wrap(<ProProjectsSection load={load} />);
      expect(screen.queryByTestId('pro-projects')).toBeNull();
      unmount();
    }
  });
});
