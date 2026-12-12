import { fireEvent, screen } from '@testing-library/react-native';
import type { HomeProjectSummary, SpineProject } from '@tatva/contracts';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { flush, isDisabled, wrap } from '../project-record/testing';
import { manageProblem } from './ProjectActions';
import { SpineProjectsScreen } from './SpineScreens';

/** 018/021 (P2.2): rename, duplicate, archive or restore, and delete from the Projects screen. */
type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
const mockOn = jest.fn(() => true);
jest.mock('@/lib/features', () => ({
  ...jest.requireActual<object>('@/lib/features'),
  useFeatureSnapshot: () => (mockOn() ? { plan_generation: { state: 'on', missing: [] } } : {}),
}));
const mockOffline = jest.fn(() => false);
jest.mock('@/lib/connection', () => ({
  ...jest.requireActual<object>('@/lib/connection'),
  useOfflineGate: (reason = 'You are offline') => {
    const offline = mockOffline();
    return { disabled: offline, reason: offline ? reason : undefined };
  },
}));

const T = '2026-11-25T06:00:00.000Z';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000a2';
const OLD = '00000000-0000-4000-8000-0000000000a3';
const spine = (o: Partial<SpineProject> = {}): SpineProject => ({
  id: A,
  name: 'Our flat',
  role: 'owner',
  invite_id: null,
  cover_file_id: null,
  asset_count: 2,
  last_activity_at: T,
  owner_first_name: 'Asha',
  ...o,
});
const summary = (o: Partial<HomeProjectSummary> = {}): HomeProjectSummary => ({
  id: A,
  name: 'Our flat',
  archived: false,
  plan_count: 2,
  updated_at: T,
  cover: null,
  ...o,
});

/** The server, kept as a small in-memory list so a refetch shows the change. */
let projects: HomeProjectSummary[];
let fail: Record<string, Error> = {};
function serve() {
  mockRequest.mockImplementation((path, opts) => {
    const method = opts?.method ?? 'GET';
    const key = `${method} ${path}`;
    for (const [prefix, err] of Object.entries(fail))
      if (key.startsWith(prefix)) return Promise.reject(err);
    if (path === '/me/projects')
      return Promise.resolve({
        data: [
          ...projects.filter((p) => !p.archived).map((p) => spine({ id: p.id, name: p.name })),
          spine({ id: B, name: 'Iyer apartment', role: 'viewer' }),
        ],
      });
    if (path.startsWith('/home-projects?archived=true'))
      return Promise.resolve({ items: projects, next_cursor: null });
    const m = /^\/home-projects\/([^/]+)(?:\/(\w+))?$/.exec(path);
    if (!m) return Promise.reject(new Error(`unexpected ${key}`));
    const [, id, verb] = m;
    const p = projects.find((x) => x.id === id)!;
    if (method === 'PATCH') p.name = (opts!.body as { name: string }).name;
    else if (method === 'DELETE') projects = projects.filter((x) => x.id !== id);
    else if (verb === 'archive') p.archived = true;
    else if (verb === 'restore') p.archived = false;
    else if (verb === 'duplicate')
      projects.push(
        summary({ id: '00000000-0000-4000-8000-0000000000a9', name: `${p.name} copy` }),
      );
    return Promise.resolve(method === 'DELETE' ? undefined : p);
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  mockOn.mockReturnValue(true);
  mockOffline.mockReturnValue(false);
  projects = [summary(), summary({ id: OLD, name: 'Old house', archived: true, plan_count: 1 })];
  fail = {};
  serve();
});

const openMenu = async (name: string) => {
  fireEvent.press(screen.getByLabelText(`Options for ${name}`));
  await flush();
};
const calls = (method: string, path: string) =>
  mockRequest.mock.calls.filter(([p, o]) => p === path && (o?.method ?? 'GET') === method).length;

it('puts a menu only on rows the member owns, and keeps archived projects in a closed section', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  expect(screen.getByLabelText('Options for Our flat')).toBeTruthy();
  expect(screen.queryByLabelText('Options for Iyer apartment')).toBeNull();
  expect(screen.getByTestId('archived-toggle')).toBeTruthy();
  expect(screen.queryByText('Old house')).toBeNull();
  fireEvent.press(screen.getByTestId('archived-toggle'));
  await flush();
  expect(screen.getByText('Old house')).toBeTruthy();
  expect(screen.getByText('Archived · 1 design')).toBeTruthy();
});

it('shows no menu and fetches nothing extra while features.plan_generation reads off', async () => {
  mockOn.mockReturnValue(false);
  wrap(<SpineProjectsScreen />);
  await flush();
  expect(screen.getByText('Our flat')).toBeTruthy();
  expect(screen.queryByLabelText('Options for Our flat')).toBeNull();
  expect(mockRequest.mock.calls.some(([p]) => p.startsWith('/home-projects?'))).toBe(false);
});

it('still lists projects, without menus, when the own-projects list fails', async () => {
  fail = { 'GET /home-projects?': new Error('boom') };
  wrap(<SpineProjectsScreen />);
  await flush();
  expect(screen.getByText('Our flat')).toBeTruthy();
  expect(screen.queryByLabelText('Options for Our flat')).toBeNull();
});

it('renames with PATCH and shows the new name', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-rename'));
  await flush();
  const field = screen.getByTestId('project-rename-name');
  fireEvent.changeText(field, '   ');
  await flush();
  expect(isDisabled(screen.getByTestId('project-rename-save'))).toBe(true);
  fireEvent.changeText(field, '  Our new flat ');
  fireEvent.press(screen.getByTestId('project-rename-save'));
  await flush();
  expect(mockRequest).toHaveBeenCalledWith(
    `/home-projects/${A}`,
    expect.objectContaining({ method: 'PATCH', body: { name: 'Our new flat' } }),
  );
  expect(screen.getByText('Our new flat')).toBeTruthy();
  expect(screen.queryByTestId('project-rename-name')).toBeNull();
});

it('duplicates with an empty body and the copy joins the list', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-duplicate'));
  await flush();
  expect(mockRequest).toHaveBeenCalledWith(
    `/home-projects/${A}/duplicate`,
    expect.objectContaining({ method: 'POST', body: {} }),
  );
  expect(screen.getByText('Our flat copy')).toBeTruthy();
});

it('archives into the archived section, and restores back out of it (archived rows offer no Rename)', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-archive'));
  await flush();
  expect(calls('POST', `/home-projects/${A}/archive`)).toBe(1);
  // Only the shared project (not the member's own) is left in the active list.
  expect(screen.getAllByTestId('project-row')).toHaveLength(1);
  fireEvent.press(screen.getByTestId('archived-toggle'));
  await flush();
  expect(screen.getAllByTestId('archived-row')).toHaveLength(2);
  await openMenu('Old house');
  expect(screen.queryByTestId('project-rename')).toBeNull();
  expect(screen.getByText('Restore')).toBeTruthy();
  fireEvent.press(screen.getByTestId('project-archive'));
  await flush();
  expect(calls('POST', `/home-projects/${OLD}/restore`)).toBe(1);
  expect(screen.getByText('Old house')).toBeTruthy();
  expect(screen.getAllByTestId('project-row')).toHaveLength(2);
});

it('deletes only after the confirm sheet, with the web wording, and the project leaves the list', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-delete'));
  await flush();
  expect(calls('DELETE', `/home-projects/${A}`)).toBe(0);
  expect(screen.getByText('Delete Our flat?')).toBeTruthy();
  expect(
    screen.getByText('Delete "Our flat" and its 2 designs? You cannot undo this here.'),
  ).toBeTruthy();
  fireEvent.press(screen.getByTestId('project-delete-confirm'));
  await flush();
  expect(calls('DELETE', `/home-projects/${A}`)).toBe(1);
  expect(screen.queryByText('Our flat')).toBeNull();
});

it('Cancel on the delete sheet deletes nothing', async () => {
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-delete'));
  await flush();
  fireEvent.press(screen.getByText('Cancel'));
  await flush();
  expect(calls('DELETE', `/home-projects/${A}`)).toBe(0);
  expect(screen.getByText('Our flat')).toBeTruthy();
});

it('a failed delete keeps the sheet open with the reason', async () => {
  fail = { [`DELETE /home-projects/${A}`]: new ApiError('NOT_FOUND', 404, 'r1') };
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  fireEvent.press(screen.getByTestId('project-delete'));
  await flush();
  fireEvent.press(screen.getByTestId('project-delete-confirm'));
  await flush();
  expect(screen.getByText('This project was deleted.')).toBeTruthy();
  expect(screen.getByTestId('project-delete-confirm')).toBeTruthy();
});

it('offline blocks every action', async () => {
  mockOffline.mockReturnValue(true);
  wrap(<SpineProjectsScreen />);
  await flush();
  await openMenu('Our flat');
  for (const id of ['project-rename', 'project-duplicate', 'project-archive', 'project-delete'])
    expect(isDisabled(screen.getByTestId(id))).toBe(true);
  fireEvent.press(screen.getByTestId('project-duplicate'));
  await flush();
  expect(calls('POST', `/home-projects/${A}/duplicate`)).toBe(0);
});

it('maps failures to the web projects page words', () => {
  expect(manageProblem(new NetworkError('r', false))).toBe(
    'We could not reach Tatva. Check your connection and try again.',
  );
  expect(manageProblem(new ApiError('DESIGN_LIMIT_REACHED', 409, 'r', { limit: 20 }))).toBe(
    'You have 20 home projects, the most allowed for now. Archive or delete one to start another.',
  );
  expect(manageProblem(new ApiError('PROJECT_ARCHIVED', 409, 'r'))).toBe(
    'This project is archived. Restore it to make changes.',
  );
  expect(manageProblem(new ApiError('NOT_FOUND', 404, 'r'))).toBe('This project was deleted.');
  expect(manageProblem(new Error('x'))).toBe('Something went wrong. Try again.');
});
