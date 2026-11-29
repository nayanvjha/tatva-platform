import { fireEvent, screen } from '@testing-library/react-native';
import type {
  ProjectAsset,
  ProjectAssetList,
  ProjectMemberList,
  SpineProject,
} from '@tatva/contracts';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import * as lib from '@/lib/project-spine';
import { flush, wrap } from '../project-record/testing';
import { SpineLibraryScreen, SpineProjectScreen, SpineProjectsScreen } from './SpineScreens';

/** G-10: the phone project spine screens (HP-01 to HP-03) in each state, against fixtures. */
type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useFocusEffect: (fn: () => void) => fn(),
  useLocalSearchParams: () => ({}),
}));

const T = '2026-11-25T06:00:00.000Z';
const PID = '00000000-0000-4000-8000-0000000000a1';
const asset = (o: Partial<ProjectAsset> = {}): ProjectAsset => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  project_id: PID,
  kind: 'studio_design',
  ref_id: '00000000-0000-4000-8000-0000000000d1',
  plan_version: null,
  title: 'Sage L-shaped kitchen',
  file_id: '00000000-0000-4000-8000-0000000000f1',
  source_kind: 'collection',
  made_with_ai: false,
  credit: 'Photo: Tatva Environment',
  available: true,
  provenance: { origin: 'collection' },
  added_by_first_name: 'Asha',
  created_at: T,
  ...o,
});
const project = (o: Partial<SpineProject> = {}): SpineProject => ({
  id: PID,
  name: 'Our flat',
  role: 'owner',
  invite_id: null,
  cover_file_id: null,
  asset_count: 2,
  last_activity_at: T,
  owner_first_name: 'Asha',
  ...o,
});
const list = (
  data: ProjectAsset[],
  counts: ProjectAssetList['counts'] = { studio_design: data.length },
): ProjectAssetList => ({
  data,
  next_cursor: null,
  counts,
  viewer_role: 'owner',
});
const people = (o: Partial<ProjectMemberList> = {}): ProjectMemberList => ({
  owner_first_name: 'Asha',
  data: [
    {
      id: '00000000-0000-4000-8000-0000000000e1',
      role: 'editor',
      status: 'active',
      first_name: 'Ravi',
      phone_last4: null,
      pending_account: false,
      created_at: T,
    },
  ],
  viewer_role: 'owner',
  viewer_member_id: null,
  max_members: 8,
  ...o,
});

beforeEach(() => mockRequest.mockReset());

describe('helpers (same words as the web)', () => {
  it('needs the spine switch; labels the source, Tatva AI and availability; opens only boards and plans', () => {
    expect(lib.spineOn({ project_spine: { state: 'on', missing: [] } } as never)).toBe(true);
    expect(lib.spineOn({} as never)).toBe(false);
    expect(lib.assetMeta(asset({ made_with_ai: true, credit: null }))).toBe(
      'From Collections · Made with Tatva AI',
    );
    expect(lib.assetMeta(asset({ available: false }))).toBe(
      'From Collections · Photo: Tatva Environment · No longer available',
    );
    expect(lib.assetRoute(asset({ kind: 'board' }))).toBe(
      '/boards/00000000-0000-4000-8000-0000000000d1',
    );
    expect(lib.assetRoute(asset())).toBeUndefined();
    expect(lib.spineQuery({ kind: 'board', made_with_ai: true })).toBe(
      'kind=board&made_with_ai=true&limit=24',
    );
    expect(lib.kindsWithItems({ board: 1, studio_design: 0, plan_version: 2 })).toEqual([
      'plan_version',
      'board',
    ]);
  });
});

describe('HP-01 Projects', () => {
  it('lists projects and an invitation (no project name until accepted); accept answers it', async () => {
    mockRequest.mockResolvedValueOnce({
      data: [
        project(),
        project({
          id: '00000000-0000-4000-8000-0000000000a2',
          name: 'Secret',
          role: 'viewer',
          invite_id: '00000000-0000-4000-8000-0000000000e9',
        }),
      ],
    });
    wrap(<SpineProjectsScreen />);
    await flush();
    expect(screen.getByText('Our flat')).toBeTruthy();
    expect(screen.getByText('Asha invited you to a home project')).toBeTruthy();
    expect(screen.queryByText('Secret')).toBeNull();
    mockRequest.mockResolvedValue({ data: [project()] });
    fireEvent.press(screen.getByText('Accept'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      '/me/project-invites/00000000-0000-4000-8000-0000000000e9/accept',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('empty', async () => {
    mockRequest.mockResolvedValueOnce({ data: [] });
    wrap(<SpineProjectsScreen />);
    await flush();
    expect(screen.getByText('No projects yet')).toBeTruthy();
  });
});

describe('HP-02 a project', () => {
  const routes = (
    o: { assets?: ProjectAsset[]; members?: ProjectMemberList; projects?: SpineProject[] } = {},
  ) =>
    mockRequest.mockImplementation((path: string) => {
      if (path === '/me/projects') return Promise.resolve({ data: o.projects ?? [project()] });
      if (path.endsWith('/members')) return Promise.resolve(o.members ?? people());
      if (path.includes('/assets'))
        return Promise.resolve(
          list(
            o.assets ?? [
              asset(),
              asset({
                id: '00000000-0000-4000-8000-0000000000b2',
                kind: 'plan_version',
                title: 'Ground floor',
              }),
            ],
            { studio_design: 1, plan_version: 1 },
          ),
        );
      return Promise.reject(new ApiError('PROJECT_NOT_FOUND', 404, 'r'));
    });

  it('shows assets with kind chips and a People section with roles', async () => {
    routes();
    wrap(<SpineProjectScreen id={PID} />);
    await flush();
    expect(screen.getByText('Sage L-shaped kitchen')).toBeTruthy();
    expect(screen.getByText('Ground floor')).toBeTruthy();
    expect(screen.getByText('All (2)')).toBeTruthy();
    expect(screen.getByText('Ravi')).toBeTruthy();
    expect(screen.getByText('Can edit')).toBeTruthy();
    expect(screen.queryByText('Leave this project')).toBeNull();
    expect(screen.queryByText(/Open in Studio|Send to Canvas|Animate/)).toBeNull();
  });

  it('a member can leave', async () => {
    routes({
      projects: [project({ role: 'viewer' })],
      members: people({
        viewer_role: 'viewer',
        viewer_member_id: '00000000-0000-4000-8000-0000000000e1',
      }),
    });
    wrap(<SpineProjectScreen id={PID} />);
    await flush();
    fireEvent.press(screen.getByText('Leave this project'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/home-projects/${PID}/members/00000000-0000-4000-8000-0000000000e1`,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('empty project, and a project the person cannot use', async () => {
    routes({ assets: [] });
    const first = wrap(<SpineProjectScreen id={PID} />);
    await flush();
    expect(screen.getByText('Nothing here yet')).toBeTruthy();
    first.unmount();
    routes({ projects: [] });
    wrap(<SpineProjectScreen id={PID} />);
    await flush();
    expect(screen.getByText('This project is not available')).toBeTruthy();
  });
});

describe('HP-03 Library', () => {
  it('lists, filters by Made with Tatva AI through the API, and offers to clear an empty filter', async () => {
    mockRequest.mockResolvedValueOnce(
      list([
        asset(),
        asset({
          id: '00000000-0000-4000-8000-0000000000b3',
          made_with_ai: true,
          credit: null,
          title: 'Tatva AI bedroom',
        }),
      ]),
    );
    wrap(<SpineLibraryScreen />);
    await flush();
    expect(screen.getByText('Tatva AI bedroom')).toBeTruthy();
    mockRequest.mockResolvedValueOnce(list([]));
    fireEvent.press(screen.getByTestId('made-with-ai-filter'));
    await flush();
    expect(mockRequest).toHaveBeenLastCalledWith(
      '/me/library?made_with_ai=true&limit=24',
      expect.anything(),
    );
    expect(screen.getByText('Nothing matches these filters')).toBeTruthy();
  });

  it('empty library', async () => {
    mockRequest.mockResolvedValueOnce(list([], {}));
    wrap(<SpineLibraryScreen />);
    await flush();
    expect(screen.getByText('Your library is empty')).toBeTruthy();
  });
});
