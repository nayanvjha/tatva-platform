import { act, fireEvent, screen } from '@testing-library/react-native';
import type { HomeProjectJob, Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as Zod from 'zod';
import { HomeProjectScreen } from '@/components/plans/HomeProjectScreen';
import type * as ApiModule from '@/lib/api';
import { show } from '@/lib/testing/fixtures';
import {
  PROJECT_MODES,
  primaryJob,
  resolveModes,
  type ProjectMode,
  type ProjectModeContext,
} from './project-modes';

/**
 * P0.3 (design parity 006, 007, 023): the home project hub's mode bar. The modes are data; each
 * opens a screen that already exists, and a mode with nothing to open is not shown. Every name is
 * a TEST FIXTURE.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('@/lib/analytics', () => ({ track: jest.fn(), useScreenView: () => undefined }));
const mockPush = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: jest.fn(),
      back: (...a: unknown[]) => mockBack(...a),
      canGoBack: () => true,
    },
    Redirect: () => null,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockSpine = { on: false };
jest.mock('@/lib/features', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/features');
  return {
    ...actual,
    useFeatures: () => (mockSpine.on ? { project_spine: { state: 'on', missing: [] } } : {}),
  };
});
const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me } };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const HP = '00000000-0000-4000-8000-000000003001';
const PLAN = '00000000-0000-4000-8000-000000003011';
const PLAN2 = '00000000-0000-4000-8000-000000003012';
const JOB_A = '00000000-0000-4000-8000-000000003021';
const JOB_B = '00000000-0000-4000-8000-000000003022';
const BOARD = '00000000-0000-4000-8000-000000003031';

const job = (over: Partial<HomeProjectJob>): HomeProjectJob => ({
  id: JOB_A,
  title: 'TEST Kitchen job',
  status: 'proposed',
  professional_name: 'TEST Meera Interiors',
  accepted_estimate_version: null,
  updated_at: '2026-12-01T06:00:00.000Z',
  ...over,
});

const ctx = (over: Partial<ProjectModeContext> = {}): ProjectModeContext => ({
  projectId: HP,
  planIds: [],
  jobs: [],
  boardIds: null,
  spine: false,
  ...over,
});

const keys = (r: { mode: ProjectMode }[]) => r.map((x) => x.mode.key);
const hrefs = (r: { target: { kind: string; href?: string } }[]) =>
  r.map((x) => (x.target.kind === 'route' ? x.target.href : 'inline'));

describe('project modes (data)', () => {
  it('spine off and no job: only Brief (inline) and Plan (the plans list) are offered', () => {
    const { bar, more } = resolveModes(ctx());
    expect(keys(bar)).toEqual(['brief', 'plan']);
    expect(hrefs(bar)).toEqual(['inline', '/plans']);
    expect(more).toEqual([]);
  });

  it('opens the only plan directly, and the list when there are several', () => {
    expect(hrefs(resolveModes(ctx({ planIds: [PLAN] })).bar)).toEqual(['inline', `/plans/${PLAN}`]);
    expect(hrefs(resolveModes(ctx({ planIds: [PLAN, PLAN2] })).bar)).toEqual(['inline', '/plans']);
  });

  it('with the spine, boards and an accepted job: Board in the bar, Estimate, Files, Milestones in More', () => {
    const { bar, more } = resolveModes(
      ctx({
        spine: true,
        boardIds: [BOARD],
        jobs: [job({ status: 'active', accepted_estimate_version: 2 })],
      }),
    );
    expect(keys(bar)).toEqual(['board', 'brief', 'plan']);
    expect(hrefs(bar)[0]).toBe(`/boards/${BOARD}`);
    expect(keys(more)).toEqual(['estimate', 'files', 'execution']);
    expect(hrefs(more)).toEqual([
      `/record/${JOB_A}`,
      `/home-projects/${HP}`,
      `/record/${JOB_A}/milestones`,
    ]);
  });

  it('Milestones needs an accepted estimate; Estimate does not', () => {
    const { more } = resolveModes(ctx({ jobs: [job({})] }));
    expect(keys(more)).toEqual(['estimate']);
  });

  it('the Estimate mode opens the live job first, then the most recently changed', () => {
    const jobs = [
      job({ id: JOB_A, status: 'closed', updated_at: '2026-12-05T06:00:00.000Z' }),
      job({ id: JOB_B, status: 'active', updated_at: '2026-11-01T06:00:00.000Z' }),
    ];
    expect(primaryJob(jobs)?.id).toBe(JOB_B);
    expect(primaryJob([])).toBeNull();
  });

  it('adding a mode is one entry in the list', () => {
    const rooms: ProjectMode = {
      key: 'rooms' as ProjectMode['key'],
      label: 'Rooms',
      icon: 'layers',
      placement: 'bar',
      sub: () => 'TEST',
      target: () => ({ kind: 'route', href: '/rooms' }),
    };
    const { bar } = resolveModes(ctx(), [...PROJECT_MODES, rooms]);
    expect(bar.map((r) => r.mode.label)).toEqual(['Brief', 'Plan', 'Rooms']);
  });
});

type Routes = Record<string, () => Promise<unknown>>;
function serve(routes: Routes) {
  mockRequest.mockImplementation((path: string, opts?: Opts) => {
    const r = routes[`${opts?.method ?? 'GET'} ${path}`] ?? routes[path];
    return r ? r() : new Promise(() => undefined);
  });
}
const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
    await Promise.resolve();
  });
};

const detail = (plans: string[]) => ({
  id: HP,
  name: 'TEST Rao residence',
  archived: false,
  plan_count: plans.length,
  updated_at: '2026-12-01T06:00:00.000Z',
  cover: null,
  brief: {
    home: 'apartment',
    plot_width_mm: 9000,
    plot_depth_mm: 12000,
    facing: null,
    bedrooms: 3,
    bathrooms: 2,
    kitchen: 'open',
  },
  requirements: null,
  design: null,
  plans: plans.map((id) => ({ id })),
});
const routes = (over: Routes = {}): Routes => ({
  [`/home-projects/${HP}/people`]: () =>
    Promise.resolve({
      project_id: HP,
      people: [
        {
          role: 'owner',
          status: 'owner',
          first_name: 'Priya',
          phone_last4: null,
          is_me: true,
          plans: [],
        },
      ],
    }),
  [`/home-projects/${HP}/steps`]: () => Promise.resolve({ project_id: HP, items: [], max: 100 }),
  [`/home-projects/${HP}`]: () => Promise.resolve(detail([PLAN])),
  [`/home-projects/${HP}/jobs`]: () =>
    Promise.resolve({ data: [job({ status: 'active', accepted_estimate_version: 1 })] }),
  [`/home-projects/${HP}/approvals`]: () => Promise.resolve({ data: [] }),
  ...over,
});

describe('HomeProjectScreen mode bar', () => {
  // The first render loads the whole screen module graph; on a busy machine that is slow.
  jest.setTimeout(180_000);
  beforeEach(() => {
    mockRequest.mockReset();
    mockPush.mockReset();
    mockBack.mockReset();
    mockSpine.on = false;
  });

  it('draws Brief and Plan in the bar and keeps the overview as it was', async () => {
    serve(routes());
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    expect(screen.getByRole('tab', { name: 'Brief' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Plan' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'More' })).toBeTruthy();
    // No board without the project spine, and no new board fetch either.
    expect(screen.queryByRole('tab', { name: 'Board' })).toBeNull();
    expect(mockRequest.mock.calls.some(([p]) => p.includes('/assets'))).toBe(false);
    // The overview is unchanged: brief, jobs, approvals, people, checklist.
    expect(screen.getByTestId('project-brief')).toBeTruthy();
    expect(screen.getByTestId('project-jobs')).toBeTruthy();
    expect(screen.getByTestId('project-approvals')).toBeTruthy();
    expect(screen.getByTestId('project-people')).toBeTruthy();
    expect(screen.getByTestId('project-checklist')).toBeTruthy();
  });

  it('Brief shows the brief inside the hub; pressing it again or back returns to the overview', async () => {
    serve(routes());
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    await press(screen.getByRole('tab', { name: 'Brief' }));
    expect(screen.getByTestId('mode-body-brief')).toBeTruthy();
    expect(screen.getByText('Apartment · 3 bedrooms · 2 bathrooms · open kitchen')).toBeTruthy();
    expect(screen.queryByTestId('project-checklist')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Brief' }).props.accessibilityState).toEqual({
      selected: true,
    });
    await press(screen.getByRole('tab', { name: 'Brief' }));
    expect(screen.getByTestId('project-checklist')).toBeTruthy();

    await press(screen.getByRole('tab', { name: 'Brief' }));
    await press(screen.getByLabelText('Back'));
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-checklist')).toBeTruthy();
  });

  it('Plan opens the project plan in the existing viewer', async () => {
    serve(routes());
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    await press(screen.getByRole('tab', { name: 'Plan' }));
    expect(mockPush).toHaveBeenCalledWith(`/plans/${PLAN}`);
  });

  it('More lists Estimate and Milestones for the job, opening the existing record screens', async () => {
    serve(routes());
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    await press(screen.getByRole('tab', { name: 'More' }));
    expect(screen.getByTestId('mode-more-sheet')).toBeTruthy();
    expect(screen.getByText('From TEST Meera Interiors')).toBeTruthy();
    expect(screen.queryByTestId('mode-more-files')).toBeNull();
    await press(screen.getByTestId('mode-more-estimate'));
    expect(mockPush).toHaveBeenCalledWith(`/record/${JOB_A}`);
    await press(screen.getByRole('tab', { name: 'More' }));
    await press(screen.getByTestId('mode-more-execution'));
    expect(mockPush).toHaveBeenCalledWith(`/record/${JOB_A}/milestones`);
  });

  it('no job: no More item, since nothing in it could open', async () => {
    serve(routes({ [`/home-projects/${HP}/jobs`]: () => Promise.resolve({ data: [] }) }));
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    expect(screen.queryByRole('tab', { name: 'More' })).toBeNull();
  });

  it('with the project spine on, a saved board adds Board and the project files', async () => {
    mockSpine.on = true;
    serve(
      routes({
        [`/home-projects/${HP}/assets?kind=board&limit=24`]: () =>
          Promise.resolve({
            data: [
              {
                id: '00000000-0000-4000-8000-000000003041',
                kind: 'board',
                ref_id: BOARD,
                available: true,
              },
            ],
            counts: { board: 1 },
            next_cursor: null,
          }),
      }),
    );
    show(<HomeProjectScreen id={HP} name="TEST Rao residence" />);
    await flush();
    await press(screen.getByRole('tab', { name: 'Board' }));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${BOARD}`);
    await press(screen.getByRole('tab', { name: 'More' }));
    await press(screen.getByTestId('mode-more-files'));
    expect(mockPush).toHaveBeenCalledWith(`/home-projects/${HP}`);
  });
});
