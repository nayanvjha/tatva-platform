import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  AUTO_STYLE_CARD,
  workspaceRoomTypeList,
  type AiRunSummary,
  type AiStatus,
  type Me,
  type WorkspaceProject,
} from '@tatva/contracts';
import type * as Zod from 'zod';
import RedesignRoute from '@/app/ai/redesign/[id]';
import VersionsRoute from '@/app/ai/versions/[projectId]';
import HistoryRoute from '@/app/ai/workspace/history/[projectId]';
import WorkspaceIndexRoute from '@/app/ai/workspace/index';
import WorkspaceProjectRoute from '@/app/ai/workspace/[projectId]';
import { openHref } from '@/components/ai/AiHistory';
import { AiHub } from '@/components/ai/AiHub';
import { NOT_SET_UP } from '@/components/NotSetUp';
import { RoomRedesign } from '@/components/ai/RoomRedesign';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { resetFeatures } from '@/lib/features';
import { emitConnection, show } from '@/lib/testing/fixtures';
import {
  WS_AUTO_STYLE,
  WS_PROJECT,
  wsConcept,
  wsId,
  wsProject,
  wsRun,
  wsStyles,
  wsTurn,
  wsReading,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';

// ARD 04B: the phone AI Redesign workspace screens, each state rendered from a stubbed API answer
// in the real contracts shape. Every project, run and picture id is a TEST FIXTURE, not AI output.
// Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
};
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
const mockAuth = {
  state: {
    kind: 'signed_in',
    me: { active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  },
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});
const mockCache = new Map<string, unknown>();
jest.mock('@/lib/offline-cache', () => ({
  readCache: (key: string) =>
    Promise.resolve(
      mockCache.has(key)
        ? { value: mockCache.get(key), savedAt: '2026-11-23T09:00:00.000Z' }
        : null,
    ),
  writeCache: (key: string, value: unknown) => mockCache.set(key, value),
  dropCache: (key: string) => mockCache.delete(key),
}));
type IntakeOpts = { onProgress: (p: number) => void };
const mockIntake = jest.fn<Promise<unknown>, [unknown, IntakeOpts]>();
const mockSample = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('@/lib/photo-intake', () => ({
  STILL_CHECKING_RETRY_MS: 5000,
  intakeStart: () => ({ kind: 'upload' }),
  intakePhoto: (p: unknown, o: IntakeOpts) => mockIntake(p, o),
  sampleAsPicked: (...a: unknown[]) => mockSample(...a),
}));

type Flags = Record<string, 'on' | 'off' | 'not_set_up'>;
const status = (over: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-01T00:00:00.000Z',
    notice_id: wsId(99),
    notice_version: '1',
  },
  active_run_id: null,
  capabilities: {
    room_redesign: { enabled: true, remaining: 5, reset_at: '2026-11-26T00:00:00.000Z' },
  },
  data_processing_regions: [],
  ...over,
});

type Handler = (opts?: RequestOpts) => Promise<unknown>;
function serve(
  {
    flags = {
      ai: 'on',
      ai_workspace: 'on',
      ai_redesign: 'on',
      sharing: 'on',
      design_exports: 'on',
    },
    project = wsProject(),
    ai = status(),
  }: { flags?: Flags; project?: WorkspaceProject | (() => WorkspaceProject); ai?: AiStatus } = {},
  over: Record<string, Handler> = {},
) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(over).find((k) => key === k || key.startsWith(k));
    if (hit) return over[hit]!(opts);
    if (key === 'GET /app/features')
      return Promise.resolve({
        flags: Object.fromEntries(
          Object.entries(flags).map(([k, s]) => [k, { state: s, missing: [] }]),
        ),
      });
    if (key === 'GET /ai/status') return Promise.resolve(ai);
    if (key === 'GET /workspace/styles')
      return Promise.resolve({ items: [], auto: { ...AUTO_STYLE_CARD } });
    if (key === 'GET /workspace/room-types') return Promise.resolve(workspaceRoomTypeList());
    if (key === `GET /workspace/projects/${WS_PROJECT}`)
      return Promise.resolve(typeof project === 'function' ? project() : project);
    if (key === `PATCH /workspace/projects/${WS_PROJECT}`) {
      const body = opts?.body as { settings?: object; title?: string };
      const p = typeof project === 'function' ? project() : project;
      return Promise.resolve({
        ...p,
        ...(body.settings ? { settings: body.settings } : {}),
        ...(body.title ? { title: body.title } : {}),
      });
    }
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;
const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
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
  await flush();
};
const openProject = async () => {
  mockParams = { projectId: WS_PROJECT };
  show(<WorkspaceProjectRoute />);
  await flush();
};
// RR-3: room type and style open from the assumption line, the rest from "More options".
const openChange = () => press(screen.getByTestId('ws-assume'));
const openMore = () => press(screen.getByTestId('ws-more-toggle'));
const generateLine = () =>
  screen.queryByTestId('ws-generate-line')?.props.children as string | undefined;

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockIntake.mockReset();
  mockSample.mockReset();
  mockCache.clear();
  mockParams = {};
  resetFeatures();
  emitConnection(true, true);
});

describe('workspace home (02-SCREEN-SPECS 1)', () => {
  it('RR-2 empty: the simple start, upload and camera on the first screen, the examples, no designs yet', async () => {
    serve({}, { 'GET /workspace/projects': () => Promise.resolve({ items: [], next: null }) });
    show(<WorkspaceIndexRoute />);
    await flush();
    expect(screen.getByText("Let's redesign your space")).toBeTruthy();
    expect(
      screen.getByText(
        'Upload a photo of your room and let Tatva AI help you imagine something beautiful.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload room photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeTruthy();
    expect(screen.getByText('Try an example')).toBeTruthy();
    for (const label of ['Living room wall', 'Bedroom wall', 'Panelled wall', 'Arched living wall'])
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    expect(screen.getByText('Your designs')).toBeTruthy();
    expect(screen.getByTestId('ws-home-empty')).toBeTruthy();
    expect(screen.getByText('No designs yet')).toBeTruthy();
    expect(screen.queryByTestId('ws-new')).toBeNull();
  });

  it('RR-2: an example on the first screen goes through the same intake and opens the new design', async () => {
    mockSample.mockResolvedValue({ uri: 'file:///s.jpg', width: 10, height: 10 });
    mockIntake.mockResolvedValue({
      kind: 'checked',
      fileId: wsId(3),
      result: 'good',
      room: { setId: wsId(2), lowResolution: false },
    });
    serve(
      {},
      {
        'GET /workspace/projects': () => Promise.resolve({ items: [], next: null }),
        'POST /workspace/projects': () => Promise.resolve(wsProject()),
      },
    );
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Bedroom wall' }));
    await flush(20);
    expect(mockIntake).toHaveBeenCalledTimes(1);
    expect(calls('POST', '/workspace/projects')[0]![1]!.body).toEqual({
      source_photo_set_id: wsId(2),
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/workspace/[projectId]',
      params: { projectId: WS_PROJECT },
    });
    // Back on the first screen, the buttons are there again (no stuck "Checking your photo").
    expect(screen.getByRole('button', { name: 'Upload room photo' })).toBeTruthy();
  });

  it('RR-2: consent comes before the photo picker on the first screen', async () => {
    serve(
      {
        ai: status({
          consent: { required: true, given_at: null, notice_id: wsId(99), notice_version: '1' },
        }),
      },
      { 'GET /workspace/projects': () => Promise.resolve({ items: [], next: null }) },
    );
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Upload room photo' }));
    expect(screen.getByText('Before we use Tatva AI')).toBeTruthy();
  });

  it('lists projects with the running note and opens one', async () => {
    serve(
      {},
      {
        'GET /workspace/projects': () =>
          Promise.resolve({
            items: [
              {
                id: WS_PROJECT,
                title: 'Living room redesign',
                room_type: 'living',
                thumbnail_file_id: null,
                current_version_id: null,
                updated_at: '2026-11-23T10:00:00.000Z',
                last_opened_at: null,
                active_run: true,
              },
            ],
            next: null,
          }),
      },
    );
    show(<WorkspaceIndexRoute />);
    await flush();
    const row = screen.getByTestId(`ws-project-${WS_PROJECT}`);
    expect(row.props.accessibilityLabel).toContain('Working on a design');
    await press(row);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/workspace/[projectId]',
      params: { projectId: WS_PROJECT },
    });
  });

  it('is not available while ai_workspace is off', async () => {
    serve({ flags: { ai: 'on', ai_workspace: 'off' } });
    show(<WorkspaceIndexRoute />);
    await flush();
    expect(screen.getByText("This part of Tatva isn't available yet.")).toBeTruthy();
  });
});

describe('new design and samples (02-SCREEN-SPECS 3.1)', () => {
  it('a sample uploads as the member photo through the shared intake, then the project opens', async () => {
    mockParams = { sample: 'living-evening-window.jpg' };
    mockSample.mockResolvedValue({
      uri: 'file:///sample.jpg',
      width: 1400,
      height: 1053,
      mimeType: 'image/jpeg',
    });
    mockIntake.mockImplementation((_picked, o: IntakeOpts) => {
      o.onProgress(0.42);
      return Promise.resolve({
        kind: 'checked',
        fileId: wsId(3),
        result: 'good',
        room: { setId: wsId(2), lowResolution: false },
      });
    });
    serve({}, { 'POST /workspace/projects': () => Promise.resolve(wsProject()) });
    show(<WorkspaceIndexRoute />);
    await flush(20);
    expect(mockSample).toHaveBeenCalledWith(expect.anything(), 'living-evening-window.jpg', null);
    expect(mockIntake).toHaveBeenCalledTimes(1);
    const create = calls('POST', '/workspace/projects')[0]!;
    expect(create[1]!.body).toEqual({ source_photo_set_id: wsId(2) });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/ai/workspace/[projectId]',
      params: { projectId: WS_PROJECT },
    });
  });

  it('uploading shows the real percentage and Cancel', async () => {
    mockParams = { new: '1' };
    serve();
    mockSample.mockResolvedValue({ uri: 'file:///s.jpg', width: 10, height: 10 });
    mockIntake.mockImplementation((_p, o: IntakeOpts) => {
      o.onProgress(0.37);
      return new Promise(() => undefined);
    });
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Bedroom wall' }));
    expect(screen.getAllByText('Uploading 37%').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Cancel upload' }).length).toBeGreaterThan(0);
  });

  it('a refused photo says why and nothing is created', async () => {
    mockParams = { new: '1' };
    serve();
    mockSample.mockResolvedValue({ uri: 'file:///s.jpg', width: 10, height: 10 });
    mockIntake.mockResolvedValue({ kind: 'refused', reason: 'person' });
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Panelled wall' }));
    expect(
      screen.getByText('This photo shows a person. Use a photo of the room only.'),
    ).toBeTruthy();
    expect(calls('POST', '/workspace/projects')).toHaveLength(0);
  });

  it('a photo with a warning asks "Use it anyway" before the project is made', async () => {
    mockParams = { new: '1' };
    serve({}, { 'POST /workspace/projects': () => Promise.resolve(wsProject()) });
    mockSample.mockResolvedValue({ uri: 'file:///s.jpg', width: 10, height: 10 });
    mockIntake.mockResolvedValue({
      kind: 'checked',
      fileId: wsId(3),
      result: 'too_dark',
      room: { setId: wsId(2), lowResolution: false },
    });
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Arched living wall' }));
    expect(screen.getByTestId('ws-intake-warn')).toBeTruthy();
    expect(calls('POST', '/workspace/projects')).toHaveLength(0);
    await press(screen.getByRole('button', { name: 'Use it anyway' }));
    expect(calls('POST', '/workspace/projects')).toHaveLength(1);
  });

  it('consent comes before any picker or sample upload', async () => {
    mockParams = { new: '1' };
    serve({
      ai: status({
        consent: { required: true, given_at: null, notice_id: wsId(99), notice_version: '1' },
      }),
    });
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Living room wall' }));
    expect(screen.getByText('Before we use Tatva AI')).toBeTruthy();
    expect(mockSample).not.toHaveBeenCalled();
  });
});

describe('project states (03-FLOWS-AND-STATES)', () => {
  it('configuring: the photo, the uses line and Generate', async () => {
    serve();
    await openProject();
    expect(screen.getByTestId('ws-shell')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeTruthy();
    expect(generateLine()).toMatch(/^Uses 1 of 5 left until/);
  });

  it('a non-uuid id is not found without a request', async () => {
    serve();
    mockParams = { projectId: 'nope' };
    show(<WorkspaceProjectRoute />);
    await flush();
    expect(screen.getByText('We could not find this design')).toBeTruthy();
    expect(calls('GET', '/workspace/projects/')).toHaveLength(0);
  });

  it('not found: a 404 project', async () => {
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}`]: () =>
          Promise.reject(new ApiError('NOT_FOUND', 404, 'r')),
      },
    );
    await openProject();
    expect(screen.getByText('We could not find this design')).toBeTruthy();
  });

  it('generating: the stage line from the run and waiting concepts, and the reopened note', async () => {
    serve({ project: wsProject({ runs: [wsRun({ concept: 2, of: 3 })] }) });
    await openProject();
    expect(screen.getByTestId('ws-stage-line').props.children).toBe('Making concept 2 of 3');
    expect(screen.getByText('A design you started is still being made.')).toBeTruthy();
    expect(screen.getAllByText('Concept 1 is on its way').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Generating' })).toBeTruthy();
  });

  it('saving: the stage says Saving your design', async () => {
    serve({ project: wsProject({ runs: [wsRun({ stage: 'saving', concepts: [wsConcept(1)] })] }) });
    await openProject();
    expect(screen.getByTestId('ws-stage-line').props.children).toBe('Saving your design');
  });

  it('success: the concept on the canvas with Tatva AI chip, and keep calls the keep route', async () => {
    const done = wsRun({
      status: 'done',
      stage: 'done',
      concept: 3,
      of: 3,
      concepts: [wsConcept(1), wsConcept(2), wsConcept(3)],
    });
    serve(
      { project: wsProject({ runs: [done] }) },
      {
        [`POST /workspace/projects/${WS_PROJECT}/versions/`]: () =>
          Promise.resolve(
            wsProject({
              runs: [{ ...done, concepts: [wsConcept(1, true), wsConcept(2), wsConcept(3)] }],
            }),
          ),
      },
    );
    await openProject();
    expect(screen.getByText('Tatva AI image')).toBeTruthy();
    await press(screen.getByTestId('ws-keep'));
    const keep = calls('POST', `/workspace/projects/${WS_PROJECT}/versions/`)[0]!;
    expect(keep[0]).toBe(
      `/workspace/projects/${WS_PROJECT}/versions/${wsConcept(1).output_id}/keep`,
    );
    expect(screen.getAllByText('Kept').length).toBeGreaterThan(0);
  });

  it('partial: what arrived, and what could not be made', async () => {
    serve({
      project: wsProject({
        runs: [wsRun({ status: 'done', stage: 'done', of: 3, concepts: [wsConcept(1)] })],
      }),
    });
    await openProject();
    expect(screen.getAllByText('Concept 2 could not be made').length).toBeGreaterThan(0);
  });

  it('failure: the error line, and "Nothing was used up" only when the run says so; Try again regenerates', async () => {
    const failed = wsRun({
      status: 'failed',
      stage: 'failed',
      error_code: 'PROVIDER_UNAVAILABLE',
      use_returned: true,
    });
    serve(
      { project: wsProject({ runs: [failed] }) },
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    expect(screen.getByTestId('ws-failure')).toBeTruthy();
    expect(screen.getByText('No concept could be made.')).toBeTruthy();
    expect(screen.getByText('Nothing was used up.')).toBeTruthy();
    expect(
      screen.getByText('The design service is busy right now. Please try again in a few minutes.'),
    ).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Try again' }));
    const body = calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)[0]![1]!.body as {
      regenerate: boolean;
    };
    expect(body.regenerate).toBe(true);
  });

  it('failure without use_returned does not claim the use came back', async () => {
    serve({
      project: wsProject({
        runs: [wsRun({ status: 'failed', stage: 'failed', error_code: 'TIMED_OUT' })],
      }),
    });
    await openProject();
    expect(screen.getByText('This took too long and was stopped.')).toBeTruthy();
    expect(screen.queryByText('Nothing was used up.')).toBeNull();
  });

  it('ARD 06 failure: a run whose checks failed says so, with no concept made', async () => {
    serve({
      project: wsProject({
        runs: [wsRun({ status: 'failed', stage: 'failed', error_code: 'CHECK_FAILED' })],
      }),
    });
    await openProject();
    expect(screen.getByText('No concept could be made.')).toBeTruthy();
    expect(screen.getByText('The result did not pass our checks.')).toBeTruthy();
    expect(screen.queryByText('Nothing was used up.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('not set up (feature): the not-set-up note in the canvas, Generate off, settings still work', async () => {
    serve({ flags: { ai: 'on', ai_workspace: 'on', ai_redesign: 'not_set_up' } });
    await openProject();
    expect(screen.getByText(NOT_SET_UP.body.ai_key)).toBeTruthy();
    expect(generateLine()).toBe('Not set up yet');
    expect(isDisabled(screen.getByRole('button', { name: 'Generate' }))).toBe(true);
    await openMore();
    expect(isDisabled(screen.getByRole('radio', { name: 'Flexible' }))).toBe(false);
  });

  it('not set up (503 from Generate, as staging answers today)', async () => {
    serve(
      {},
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.reject(new ApiError('AI_DISABLED', 503, 'r', { reason: 'not_set_up' })),
      },
    );
    await openProject();
    await press(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByText(NOT_SET_UP.body.ai_key)).toBeTruthy();
    expect(generateLine()).toBe('Not set up yet');
  });

  it('limit reached: uses 0 with the reset date, and a 429 with its date', async () => {
    serve({
      project: wsProject({
        uses: { remaining: 0, limit: 5, reset_at: '2026-11-26T00:00:00.000Z', period_days: 7 },
      }),
    });
    await openProject();
    expect(screen.getByTestId('ws-limit')).toBeTruthy();
    expect(generateLine()).toMatch(/^No uses left until/);
  });

  it('limit reached from a 429', async () => {
    serve(
      {},
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.reject(
            new ApiError('AI_LIMIT_REACHED', 429, 'r', { reset_at: '2026-11-26T00:00:00.000Z' }),
          ),
      },
    );
    await openProject();
    await press(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByTestId('ws-limit')).toBeTruthy();
  });

  it('consent needed: the button asks and opens the consent sheet', async () => {
    serve({
      ai: status({
        consent: { required: true, given_at: null, notice_id: wsId(99), notice_version: '1' },
      }),
    });
    await openProject();
    await press(screen.getByRole('button', { name: 'Allow Tatva AI to generate' }));
    expect(screen.getByText('Before we use Tatva AI')).toBeTruthy();
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)).toHaveLength(0);
  });

  it('run in progress (409) and paused (status)', async () => {
    serve(
      {},
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.reject(
            new ApiError('AI_RUN_IN_PROGRESS', 409, 'r', { capability: 'room_redesign' }),
          ),
      },
    );
    await openProject();
    await press(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByTestId('ws-run-elsewhere')).toBeTruthy();
  });

  it('paused: the kill switch shows its note and turns Generate off', async () => {
    serve({ ai: status({ paused: true }) });
    await openProject();
    expect(screen.getByTestId('ws-paused')).toBeTruthy();
    expect(generateLine()).toBe('Paused for now');
  });

  it('offline: the cached project read-only, Generate off', async () => {
    mockCache.set(`ws:project:${WS_PROJECT}`, wsProject({ title: 'Cached room' }));
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}`]: () =>
          Promise.reject(new NetworkError('r', false)),
      },
    );
    await openProject();
    expect(screen.getByTestId('ws-offline')).toBeTruthy();
    expect(screen.getByTestId('ws-title').props.value).toBe('Cached room');
    expect(generateLine()).toBe('You are offline');
  });

  it('generate sends the settings, the capped concepts and one idempotency key per press', async () => {
    serve(
      { project: wsProject({ settings: { room_type: 'pooja', concepts: 3 } }) },
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    await press(screen.getByRole('button', { name: 'Generate' }));
    const [, opts] = calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)[0]!;
    expect(opts!.body).toEqual({
      settings: { room_type: 'pooja', concepts: 1 },
      concepts: 1,
      regenerate: false,
    });
    expect(opts!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByTestId('ws-stage-line').props.children).toBe('Waiting to start');
  });

  it('compare, share and export open from a kept version', async () => {
    const v = wsVersion(1, { is_current: true });
    serve(
      { project: wsProject({ versions: [v], current_version_id: v.id }) },
      {
        [`GET /rooms/projects/${WS_PROJECT}/sharing`]: () => new Promise(() => undefined),
        'GET /conversations': () => new Promise(() => undefined),
        [`POST /rooms/versions/${v.id}/exports`]: () => new Promise(() => undefined),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-compare'));
    expect(screen.getByRole('adjustable', { name: 'Before and after divider' })).toBeTruthy();
    // RR-4: a saved design offers "Share or download" in the save place; it opens the More row.
    await press(screen.getByTestId('ws-save-share'));
    await press(screen.getByTestId('ws-share'));
    await press(screen.getByTestId('ws-export'));
    expect(calls('POST', `/rooms/versions/${v.id}/exports`)).toHaveLength(1);
  });

  it('share and export are not rendered while their switches are off', async () => {
    const v = wsVersion(1, { is_current: true });
    serve({
      flags: { ai: 'on', ai_workspace: 'on', ai_redesign: 'on' },
      project: wsProject({ versions: [v], current_version_id: v.id }),
    });
    await openProject();
    expect(screen.queryByTestId('ws-share')).toBeNull();
    expect(screen.queryByTestId('ws-export')).toBeNull();
  });

  it('"All versions" opens the full history sheet (ARD 10)', async () => {
    const v = wsVersion(1, { is_current: true });
    serve({ project: wsProject({ versions: [v], current_version_id: v.id }) });
    await openProject();
    // RR-4: All versions sits in the result row's More.
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByRole('button', { name: 'All versions' }));
    expect(screen.getByTestId('ws-history')).toBeTruthy();
    expect(screen.getByTestId(`ws-history-row-${v.id}`)).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalledWith({
      pathname: '/ai/workspace/history/[projectId]',
      params: { projectId: WS_PROJECT },
    });
  });

  it('ARD 10: the Chat tab shows only while chat_state is on or not set up', async () => {
    serve({ project: wsProject({ chat_state: 'on' }) });
    await openProject();
    await press(screen.getByRole('radio', { name: 'Chat' }));
    expect(screen.getByTestId('ws-chat-input')).toBeTruthy();
    expect(
      screen.getByText('Tell me what to change. I will say what I plan before anything changes.'),
    ).toBeTruthy();
  });

  it('ARD 10: no Chat tab while chat_state is off or absent', async () => {
    serve({ project: wsProject({ chat_state: 'off' }) });
    await openProject();
    expect(screen.queryByRole('radio', { name: 'Chat' })).toBeNull();
    expect(screen.queryByTestId('ws-chat')).toBeNull();
  });

  it('refresh stopped: 5 failed reads show Check again', async () => {
    jest.useFakeTimers();
    let n = 0;
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}`]: () =>
          n++ === 0
            ? Promise.resolve(wsProject({ runs: [wsRun()] }))
            : Promise.reject(new NetworkError('r', false)),
      },
    );
    await openProject();
    for (const ms of [2000, 4000, 8000, 15000, 15000]) {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
      await flush();
    }
    expect(screen.getByTestId('ws-refresh-stopped')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    jest.useRealTimers();
  });
});

describe('T2-3: Make the moodboard', () => {
  it('makes a board from the selected concept and opens it', async () => {
    const run = wsRun({
      run_id: wsId(20),
      status: 'done',
      stage: 'done',
      concept: 1,
      of: 1,
      concepts: [wsConcept(1)],
    });
    serve(
      { project: wsProject({ runs: [run] }) },
      { 'POST /workspace/projects/': () => Promise.resolve({ board_id: wsId(77) }) },
    );
    await openProject();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-make-moodboard'));
    await flush();
    const post = mockRequest.mock.calls.find(
      ([path, o]) => o?.method === 'POST' && String(path).endsWith('/moodboard'),
    );
    expect(post).toBeTruthy();
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/boards/[id]', params: { id: wsId(77) } });
  });
});

describe('T2-7a: Plan this room in 3D', () => {
  const run = () =>
    wsRun({
      run_id: wsId(20),
      status: 'done',
      stage: 'done',
      concept: 1,
      of: 1,
      concepts: [wsConcept(1)],
    });

  it('two taps from the design: the sheet opens prefilled and Create sends the concept', async () => {
    const outputId = run().concepts[0]!.output_id;
    serve(
      { project: wsProject({ runs: [run()], reading: wsReading(), scene_state: 'on' }) },
      {
        [`GET /workspace/projects/${WS_PROJECT}/scene-sizes`]: () =>
          Promise.resolve({
            sizes: {
              width_mm: 3600,
              depth_mm: 3000,
              ceiling_height_mm: 2900,
              on_site_confirmed: false,
            },
          }),
        [`POST /workspace/projects/${WS_PROJECT}/scene`]: () =>
          Promise.resolve({
            design_project_id: wsId(81),
            readiness: 'concept_only',
            placed: [],
            not_placed: [],
            labels: { approximate: true },
          }),
        [`GET /workspace/projects/${WS_PROJECT}/scenes/`]: () =>
          Promise.resolve({
            design_project_id: wsId(81),
            source_output_id: outputId,
            pieces: [],
            lines: [],
            labels: { estimate: true },
          }),
        'GET /workspace/from-design': () => Promise.reject(new Error('older server')),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-plan-3d'));
    await flush();
    expect(calls('GET', `/workspace/projects/${WS_PROJECT}/scene-sizes`)).toHaveLength(1);
    expect(screen.getByTestId('scene-prefilled')).toBeTruthy();
    expect(screen.getByTestId('scene-width').props.value).toBe('3.6');
    await press(screen.getByTestId('scene-create'));
    await flush();
    const post = calls('POST', `/workspace/projects/${WS_PROJECT}/scene`)[0];
    const body = post![1]!.body as { source_output_id?: string; dimensions: object };
    expect(body.source_output_id).toBe(outputId);
    expect(body.dimensions).toEqual({ width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 });
    expect(screen.getByTestId('scene-result')).toBeTruthy();
  });

  it('is off until the room is read', async () => {
    serve({ project: wsProject({ runs: [run()], scene_state: 'on' }) });
    await openProject();
    await press(screen.getByTestId('ws-more'));
    expect(isDisabled(screen.getByTestId('ws-plan-3d'))).toBe(true);
  });

  it('is absent while scene_state is off', async () => {
    serve({ project: wsProject({ runs: [run()], reading: wsReading(), scene_state: 'off' }) });
    await openProject();
    await press(screen.getByTestId('ws-more'));
    expect(screen.queryByTestId('ws-plan-3d')).toBeNull();
  });
});

describe('RR-4: the result row', () => {
  const done = (over: Partial<Parameters<typeof wsRun>[0]> = {}) =>
    wsRun({
      run_id: wsId(20),
      status: 'done',
      stage: 'done',
      concept: 1,
      of: 1,
      concepts: [wsConcept(1)],
      ...over,
    });

  it('a new result: Save design and More like this on the main row, Compare on the picture', async () => {
    serve({ project: wsProject({ runs: [done()] }) });
    await openProject();
    const row = screen.getByTestId('ws-result-actions');
    expect(row).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save design' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More like this' })).toBeTruthy();
    // AIA-5: the design report ("Design details") is grouped under More, so More shows, closed.
    expect(screen.getByRole('button', { name: 'More for this design' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Compare with original' })).toBeTruthy();
    // Grouped, not shown at first: Change one part, All versions, Share, Download.
    expect(screen.queryByTestId('ws-more-menu')).toBeNull();
    expect(screen.queryByTestId('ws-share')).toBeNull();
    expect(screen.queryByTestId('ws-export')).toBeNull();
    expect(screen.queryByRole('button', { name: 'All versions' })).toBeNull();
    // Not saved yet: nothing to share.
    expect(screen.queryByTestId('ws-save-share')).toBeNull();
  });

  it('Save design calls the existing keep route once, then offers Share or download', async () => {
    const v = wsVersion(1);
    let resolveKeep: (p: WorkspaceProject) => void = () => undefined;
    serve(
      {
        project: wsProject({
          runs: [done({ concepts: [wsConcept(1, false, { version_id: v.id })] })],
          versions: [v],
        }),
      },
      {
        [`POST /workspace/projects/${WS_PROJECT}/versions/`]: () =>
          new Promise<WorkspaceProject>((r) => {
            resolveKeep = r;
          }),
        [`GET /rooms/projects/${WS_PROJECT}/sharing`]: () => new Promise(() => undefined),
        'GET /conversations': () => new Promise(() => undefined),
        [`POST /rooms/versions/${v.id}/exports`]: () => new Promise(() => undefined),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-keep'));
    // A second press while the first is waiting sends nothing.
    await press(screen.getByTestId('ws-keep'));
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/versions/`)).toHaveLength(1);
    await act(async () => {
      resolveKeep(
        wsProject({
          runs: [done({ concepts: [wsConcept(1, true, { version_id: v.id })] })],
          versions: [v],
        }),
      );
      await Promise.resolve();
    });
    await flush();
    expect(screen.queryByTestId('ws-keep')).toBeNull();
    expect(screen.getByRole('button', { name: 'Saved. Share or download' })).toBeTruthy();
    await press(screen.getByTestId('ws-save-share'));
    await press(screen.getByTestId('ws-export'));
    expect(calls('POST', `/rooms/versions/${v.id}/exports`)).toHaveLength(1);
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/versions/`)).toHaveLength(1);
  });

  it('saved with sharing and downloads off: just Saved, no share or download anywhere', async () => {
    const v = wsVersion(1);
    serve({
      flags: { ai: 'on', ai_workspace: 'on', ai_redesign: 'on' },
      project: wsProject({
        runs: [done({ concepts: [wsConcept(1, true, { version_id: v.id })] })],
        versions: [v],
      }),
    });
    await openProject();
    expect(screen.getByTestId('ws-saved-mark')).toBeTruthy();
    await press(screen.getByTestId('ws-more'));
    expect(screen.queryByTestId('ws-share')).toBeNull();
    expect(screen.queryByTestId('ws-export')).toBeNull();
    expect(screen.getByRole('button', { name: 'All versions' })).toBeTruthy();
  });

  it('only sharing on: the save place shares at once', async () => {
    const v = wsVersion(1);
    serve(
      {
        flags: { ai: 'on', ai_workspace: 'on', ai_redesign: 'on', sharing: 'on' },
        project: wsProject({
          runs: [done({ concepts: [wsConcept(1, true, { version_id: v.id })] })],
          versions: [v],
        }),
      },
      {
        [`GET /rooms/projects/${WS_PROJECT}/sharing`]: () => new Promise(() => undefined),
        'GET /conversations': () => new Promise(() => undefined),
      },
    );
    await openProject();
    expect(screen.getByRole('button', { name: 'Saved. Share' })).toBeTruthy();
    await press(screen.getByTestId('ws-save-share'));
    expect(calls('GET', `/rooms/projects/${WS_PROJECT}/sharing`).length).toBeGreaterThan(0);
  });

  it('More like this: one new design with the same choices, a fresh key, regenerate on', async () => {
    serve(
      { project: wsProject({ settings: { room_type: 'living' }, runs: [done()] }) },
      {
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    // Never runs by itself.
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)).toHaveLength(0);
    expect(screen.getByTestId('ws-more-like-line').props.children).toMatch(/^Uses 1 of 5 left/);
    await press(screen.getByTestId('ws-more-like'));
    const sent = calls('POST', `/workspace/projects/${WS_PROJECT}/generations`);
    expect(sent).toHaveLength(1);
    const [, opts] = sent[0]!;
    expect(opts!.body).toEqual({
      settings: { room_type: 'living', concepts: 1 },
      concepts: 1,
      regenerate: true,
    });
    expect(opts!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByTestId('ws-stage-line').props.children).toBe('Waiting to start');
  });

  it('More like this is off with its reason when no uses are left', async () => {
    serve({
      project: wsProject({
        runs: [done()],
        uses: { remaining: 0, limit: 5, reset_at: '2026-11-26T00:00:00.000Z', period_days: 7 },
      }),
    });
    await openProject();
    expect(isDisabled(screen.getByTestId('ws-more-like'))).toBe(true);
    expect(screen.getByTestId('ws-more-like-line').props.children).toMatch(/^No uses left until/);
  });

  it('Refine with Tatva AI opens the Chat tab, only while chat is on', async () => {
    serve({ project: wsProject({ chat_state: 'on', runs: [done()] }) });
    await openProject();
    await press(screen.getByTestId('ws-refine'));
    expect(screen.getByTestId('ws-chat-input')).toBeTruthy();
    expect(
      (screen.getByRole('radio', { name: 'Chat' }).props as { accessibilityState: object })
        .accessibilityState,
    ).toMatchObject({ checked: true });
  });

  it('Refine with Tatva AI is hidden while chat is not set up or off', async () => {
    serve({ project: wsProject({ chat_state: 'not_set_up', runs: [done()] }) });
    await openProject();
    expect(screen.queryByTestId('ws-refine')).toBeNull();
  });

  it('Change one part and All versions sit in More (nothing removed)', async () => {
    const v = wsVersion(1, { is_current: true });
    serve({
      project: wsProject({
        versions: [v],
        current_version_id: v.id,
        edits_state: 'on',
      }),
    });
    await openProject();
    expect(screen.queryByTestId('ws-edit-region')).toBeNull();
    await press(screen.getByTestId('ws-more'));
    expect(screen.getByTestId('ws-more-menu')).toBeTruthy();
    expect(screen.getByTestId('ws-edit-region')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All versions' })).toBeTruthy();
    expect(screen.getByTestId('ws-share')).toBeTruthy();
    expect(screen.getByTestId('ws-export')).toBeTruthy();
  });

  it.each([
    ['stored', wsId(61), 'Your design is ready'],
    ['not stored yet', null, ''],
  ])('a run watched to the end with its picture %s', async (_name, fileId, line) => {
    jest.useFakeTimers();
    let n = 0;
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}`]: () =>
          Promise.resolve(
            n++ === 0
              ? wsProject({ runs: [wsRun({ of: 1 })] })
              : wsProject({
                  runs: [done({ concepts: [wsConcept(1, false, { file_id: fileId })] })],
                }),
          ),
      },
    );
    await openProject();
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    await flush();
    const shown = screen.queryByTestId('ws-stage-line')?.props.children as string | undefined;
    if (fileId) expect(shown).toBe(line);
    else {
      expect(shown).toBeUndefined();
      expect(screen.queryByText('Your design is ready')).toBeNull();
      expect(screen.getByTestId('ws-failure')).toBeTruthy();
    }
    jest.useRealTimers();
  });

  it('no success words and no Save before the concept picture is stored', async () => {
    serve({
      project: wsProject({
        runs: [done({ concepts: [wsConcept(1, false, { file_id: null })] })],
      }),
    });
    await openProject();
    expect(screen.queryByText('Your design is ready')).toBeNull();
    expect(screen.queryByText('Your designs are ready')).toBeNull();
    expect(screen.queryByTestId('ws-keep')).toBeNull();
    expect(screen.queryByTestId('ws-more-like')).toBeNull();
  });
});

describe('history (02-SCREEN-SPECS 4.8)', () => {
  it('duplicate opens the copy in the workspace', async () => {
    const v = wsVersion(1, { is_current: true });
    serve(
      {},
      {
        [`GET /rooms/projects/${WS_PROJECT}/versions`]: () =>
          Promise.resolve({
            project_id: WS_PROJECT,
            project_title: 'Living',
            current_version_id: v.id,
            items: [v],
          }),
        [`POST /rooms/versions/${v.id}/duplicate`]: () =>
          Promise.resolve({
            project_id: wsId(7),
            project_title: 'Copy',
            current_version_id: null,
            items: [],
          }),
      },
    );
    mockParams = { projectId: WS_PROJECT };
    show(<HistoryRoute />);
    await flush();
    await press(screen.getByRole('button', { name: 'Copy to a new project' }));
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/ai/workspace/[projectId]',
      params: { projectId: wsId(7) },
    });
  });
});

describe('entry points and redirects (04B)', () => {
  it('redesign new?set= hands off into a workspace project while ai_workspace is on', async () => {
    serve({}, { 'POST /workspace/projects': () => Promise.resolve(wsProject()) });
    mockParams = { id: 'new', set: wsId(2) };
    show(<RedesignRoute />);
    await flush();
    expect(calls('POST', '/workspace/projects')[0]![1]!.body).toEqual({
      source_photo_set_id: wsId(2),
    });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/ai/workspace/[projectId]',
      params: { projectId: WS_PROJECT },
    });
  });

  it('a redesign run id hands off with from_redesign_run_id', async () => {
    serve({}, { 'POST /workspace/projects': () => Promise.resolve(wsProject()) });
    mockParams = { id: wsId(20) };
    show(<RedesignRoute />);
    await flush();
    expect(calls('POST', '/workspace/projects')[0]![1]!.body).toEqual({
      from_redesign_run_id: wsId(20),
    });
  });

  it('with ai_workspace off the old redesign screen renders and nothing is created', async () => {
    serve(
      { flags: { ai: 'on', ai_workspace: 'off', ai_redesign: 'on' } },
      {
        'GET /taxonomy/styles': () => Promise.resolve({ data: [] }),
      },
    );
    mockParams = { id: 'new', set: wsId(2) };
    show(<RedesignRoute />);
    await flush();
    expect(calls('POST', '/workspace/projects')).toHaveLength(0);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('versions with a redesign run hand off; without a run the old screen stays', async () => {
    serve(
      {},
      {
        [`GET /rooms/redesigns?project_id=${WS_PROJECT}`]: () =>
          Promise.resolve({ items: [{ run: { id: wsId(20) } }] }),
        'POST /workspace/projects': () => Promise.resolve(wsProject()),
      },
    );
    mockParams = { projectId: WS_PROJECT };
    show(<VersionsRoute />);
    await flush();
    expect(calls('POST', '/workspace/projects')[0]![1]!.body).toEqual({
      from_redesign_run_id: wsId(20),
    });
  });

  it('versions with no run keep the current screen', async () => {
    serve(
      {},
      {
        [`GET /rooms/redesigns?project_id=${WS_PROJECT}`]: () => Promise.resolve({ items: [] }),
        [`GET /rooms/projects/${WS_PROJECT}/versions`]: () => new Promise(() => undefined),
      },
    );
    mockParams = { projectId: WS_PROJECT };
    show(<VersionsRoute />);
    await flush();
    expect(calls('POST', '/workspace/projects')).toHaveLength(0);
    expect(calls('GET', `/rooms/projects/${WS_PROJECT}/versions`)).toHaveLength(1);
  });

  it('versions with ai_workspace off never ask for runs', async () => {
    serve(
      { flags: { ai: 'on', ai_workspace: 'off' } },
      {
        [`GET /rooms/projects/${WS_PROJECT}/versions`]: () => new Promise(() => undefined),
      },
    );
    mockParams = { projectId: WS_PROJECT };
    show(<VersionsRoute />);
    await flush();
    expect(calls('GET', '/rooms/redesigns')).toHaveLength(0);
  });

  it('Tatva AI history opens a finished or partial room redesign at /ai/redesign/<runId>', () => {
    const row = (over: Partial<AiRunSummary>) =>
      ({ id: wsId(20), capability: 'room_redesign', status: 'done', ...over }) as AiRunSummary;
    expect(openHref(row({}))).toBe(`/ai/redesign/${wsId(20)}`);
    expect(openHref(row({ status: 'partial' }))).toBe(`/ai/redesign/${wsId(20)}`);
    expect(openHref(row({ status: 'failed' }))).toBeNull();
  });

  it('Tatva AI hub shows Tatva AI Redesign card while ai_workspace is not off', async () => {
    serve();
    show(<AiHub />);
    await flush();
    await press(screen.getByTestId('ai-start-workspace'));
    expect(mockPush).toHaveBeenCalledWith('/ai/workspace');
  });

  it('T2-1: with ai_workspace on, the hub has one way in to a room design', async () => {
    serve();
    show(<AiHub />);
    await flush();
    expect(screen.getByText('Design my room with Tatva AI')).toBeTruthy();
    expect(screen.queryByTestId('ai-start-room-photo')).toBeNull();
    expect(screen.queryByTestId('ai-start-wall')).toBeNull();
  });

  it('Tatva AI hub hides the card while ai_workspace is off', async () => {
    serve({ flags: { ai: 'on', ai_workspace: 'off' } });
    show(<AiHub />);
    await flush();
    expect(screen.queryByTestId('ai-start-workspace')).toBeNull();
  });
});

describe('RoomRedesign poll fix (front-end audit 8.1)', () => {
  it('a failed read is retried 3 times on 2, 4, 8 s, then shows Try again, which recovers', async () => {
    jest.useFakeTimers();
    let fail = true;
    const runId = wsId(20);
    serve(
      { flags: { ai: 'on', ai_redesign: 'on' } },
      {
        [`GET /rooms/redesigns/${runId}`]: () =>
          fail
            ? Promise.reject(new NetworkError('r', false))
            : Promise.resolve({
                run: {
                  id: runId,
                  capability: 'room_redesign',
                  status: 'running',
                  created_at: '2026-11-23T10:00:00.000Z',
                  kept_count: 0,
                  cover_output_id: null,
                  progress: { stage: 'queued' },
                  output: null,
                  outputs: [],
                  provenance: null,
                  error_code: null,
                  finished_at: null,
                },
                project_id: WS_PROJECT,
                project_title: 'Room redesign',
                base_version: 0,
                set_id: wsId(2),
                source_file_id: wsId(3),
                parent_run_id: null,
                request: {
                  description: '',
                  style_id: null,
                  style_name: null,
                  budget: 'refresh',
                  keep: [],
                  area: null,
                  variations: 1,
                },
                saved_file_id: null,
                saved_at: null,
                created_at: '2026-11-23T10:00:00.000Z',
              }),
      },
    );
    show(<RoomRedesign runId={runId} />);
    await flush();
    const reads = () => calls('GET', `/rooms/redesigns/${runId}`).length;
    expect(reads()).toBe(1);
    for (const [ms, n] of [
      [2000, 2],
      [4000, 3],
      [8000, 4],
    ] as const) {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
      await flush();
      expect(reads()).toBe(n);
    }
    const retry = screen.getByRole('button', { name: /try again/i });
    fail = false;
    await press(retry);
    expect(reads()).toBe(5);
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    jest.useRealTimers();
  });
});

describe('ARD 06 image-to-image engine on the phone', () => {
  const PROMPT_ASSIST = `POST /workspace/projects/${WS_PROJECT}/prompt-assist`;
  const named = wsRun({
    status: 'done',
    stage: 'done',
    of: 2,
    brief_source: 'controls',
    concepts: [
      wsConcept(1, false, {
        concept_label: 'Warm minimal',
        why: [{ text: 'Warm wood because you chose Japandi.', cites: ['direction.materials'] }],
        palette: ['#f2ede4', '#8a6f4e', '#2f3b33'],
        preservation: 'conceptual',
      }),
      wsConcept(2, true, { concept_label: 'Earthy calm' }),
    ],
  });

  it('the selected concept shows Why this design with its chips, names and kept tags', async () => {
    serve({ project: wsProject({ runs: [named] }) });
    await openProject();
    expect(screen.getByRole('button', { name: /Concept 1: Warm minimal, Not kept/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Concept 2: Earthy calm, Kept/ })).toBeTruthy();
    expect(screen.getByText('Why this design')).toBeTruthy();
    expect(screen.getByText('Warm wood because you chose Japandi.')).toBeTruthy();
    expect(screen.getByText('Brief made from your choices')).toBeTruthy();
    expect(screen.getByText('Conceptual idea')).toBeTruthy();
    expect(screen.getByLabelText('Colour 2 of 3')).toBeTruthy();
    // The second concept has no why lines: selecting it shows none.
    await press(screen.getByRole('button', { name: /Concept 2: Earthy calm/ }));
    expect(screen.queryByText('Why this design')).toBeNull();
  });

  it('partial: the active words, then the final words', async () => {
    serve({
      project: wsProject({
        runs: [wsRun({ status: 'partial', stage: 'partial', of: 3, concepts: [wsConcept(1)] })],
      }),
    });
    await openProject();
    expect(screen.getByTestId('ws-stage-line').props.children).toBe(
      '1 of 3 concepts are ready. The rest are on their way.',
    );
  });

  it('partial final: the words when the run ended partial', async () => {
    const run = wsRun({ status: 'partial', stage: 'partial', of: 3, concepts: [wsConcept(1)] });
    let current = wsProject({ runs: [run] });
    jest.useFakeTimers();
    serve({ project: () => current });
    await openProject();
    current = wsProject({ runs: [{ ...run, status: 'failed', stage: 'partial' }] });
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    await flush();
    expect(screen.getByTestId('ws-stage-line').props.children).toBe(
      '1 of 3 concepts were made. The others could not be made.',
    );
    jest.useRealTimers();
  });

  it('description dropped on the latest run says part was not used', async () => {
    serve({
      project: wsProject({
        runs: [{ ...named, description_dropped: true }],
      }),
    });
    await openProject();
    expect(screen.getByTestId('ws-description-dropped')).toBeTruthy();
    expect(screen.getByText('Part of your description was not used')).toBeTruthy();
  });

  it('Improve is hidden when the project says prompt_assist is false', async () => {
    serve({ project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: false }) });
    await openProject();
    expect(screen.queryByTestId('ws-improve')).toBeNull();
  });

  it('Improve is hidden offline', async () => {
    serve({ project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: true }) });
    await openProject();
    expect(screen.getByTestId('ws-improve')).toBeTruthy();
    act(() => emitConnection(false, false));
    await flush();
    expect(screen.queryByTestId('ws-improve')).toBeNull();
  });

  it('Improve calls the route, replaces the words and saves them; Undo goes back', async () => {
    serve(
      { project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: true }) },
      {
        [PROMPT_ASSIST]: () => Promise.resolve({ prompt: 'Warm oak floor and linen.' }),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-improve'));
    const sent = calls('POST', `/workspace/projects/${WS_PROJECT}/prompt-assist`);
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]!.body).toEqual({ prompt: 'warm wood' });
    expect(sent[0]![1]!.idempotencyKey).toBeUndefined();
    expect(screen.getByTestId('ws-prompt').props.value).toBe('Warm oak floor and linen.');
    expect(screen.getByText('Text improved. You can undo this.')).toBeTruthy();
    await press(screen.getByTestId('ws-improve-undo'));
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
  });

  it('an Improve error leaves the words unchanged', async () => {
    serve(
      { project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: true }) },
      {
        [PROMPT_ASSIST]: () => Promise.reject(new ApiError('AI_POLICY_BLOCKED', 422, 'r')),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-improve'));
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
    expect(
      screen.getByText('We could not improve the text. Your words are unchanged.'),
    ).toBeTruthy();
  });

  it('a 403 consent answer opens the consent sheet and retries once after Agree', async () => {
    let n = 0;
    serve(
      { project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: true }) },
      {
        [PROMPT_ASSIST]: () => {
          n += 1;
          return n === 1
            ? Promise.reject(new ApiError('AI_CONSENT_REQUIRED', 403, 'r'))
            : Promise.resolve({ prompt: 'Warm oak floor and linen.' });
        },
        'POST /me/consents': () => Promise.resolve({ me: mockAuth.state.me }),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-improve'));
    expect(screen.getByText('Before we use Tatva AI')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Agree and continue' }));
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/prompt-assist`)).toHaveLength(2);
    expect(screen.getByTestId('ws-prompt').props.value).toBe('Warm oak floor and linen.');
  });

  it('closing the consent sheet stops quietly with the words unchanged', async () => {
    serve(
      { project: wsProject({ settings: { prompt: 'warm wood' }, prompt_assist: true }) },
      {
        [PROMPT_ASSIST]: () => Promise.reject(new ApiError('AI_CONSENT_REQUIRED', 403, 'r')),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-improve'));
    await press(screen.getByRole('button', { name: 'Not now' }));
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/prompt-assist`)).toHaveLength(1);
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
    expect(
      screen.queryByText('We could not improve the text. Your words are unchanged.'),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Improve' })).toBeTruthy();
  });
});

describe('ARD 07 design intelligence on the phone', () => {
  const PATCH = `/workspace/projects/${WS_PROJECT}`;
  const PREFS = {
    liked_styles: ['japandi'],
    disliked_styles: [],
    liked_materials: ['light-oak', 'cane'],
    avoid_materials: [],
    colour_mood: null,
    updated_at: '2026-11-24T08:00:00.000Z',
  };
  const FOOTER = 'Guidance only. Follow what suits your home.';
  const patches = () =>
    calls('PATCH', PATCH).map(
      ([, o]) => (o!.body as { settings: Record<string, unknown> }).settings,
    );
  const debounce = async () => {
    act(() => {
      jest.advanceTimersByTime(900);
    });
    await flush();
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('style cards come from the styles list; routine saves and Generate leave preferences out', async () => {
    jest.useFakeTimers();
    const styles = wsStyles();
    serve(
      { project: wsProject({ settings: { room_type: 'living', preferences: PREFS } }) },
      {
        'GET /workspace/styles': () => Promise.resolve({ items: styles, auto: WS_AUTO_STYLE }),
        // As the server: a PATCH without preferences keeps the stored ones.
        [`PATCH ${PATCH}`]: (opts) => {
          const settings = (opts!.body as { settings: object }).settings;
          return Promise.resolve(wsProject({ settings: { preferences: PREFS, ...settings } }));
        },
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    await openChange();
    const japandi = styles.find((s) => s.slug === 'japandi')!;
    expect(screen.getByLabelText(japandi.swatch_label)).toBeTruthy();
    await press(screen.getByRole('radio', { name: japandi.display_name }));
    await press(screen.getByRole('radio', { name: 'Pooja room or corner' }));
    await debounce();
    const saved = patches();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({ room_type: 'pooja', style_id: japandi.id });
    expect('preferences' in saved[0]!).toBe(false);

    await press(screen.getByRole('button', { name: 'Generate' }));
    const gen = calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)[0]![1]!.body as {
      settings: Record<string, unknown>;
    };
    expect(gen.settings.style_id).toBe(japandi.id);
    expect('preferences' in gen.settings).toBe(false);
    // The kept preferences still show after Generate (the server kept them).
    await openMore();
    await press(screen.getByTestId('ws-fine-toggle'));
    expect(screen.getByRole('button', { name: 'Remove Japandi' })).toBeTruthy();
  });

  it('styles that did not load say so; Retry reads the list again', async () => {
    let n = 0;
    serve(
      {},
      {
        'GET /workspace/styles': () =>
          n++ === 0
            ? Promise.reject(new NetworkError('r', false))
            : Promise.resolve({ items: wsStyles(), auto: WS_AUTO_STYLE }),
      },
    );
    await openProject();
    await openChange();
    expect(screen.getByText('Styles did not load')).toBeTruthy();
    expect(screen.getByTestId('ws-style-auto')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Retry' }));
    expect(calls('GET', '/workspace/styles')).toHaveLength(2);
    expect(screen.queryByText('Styles did not load')).toBeNull();
    expect(screen.getAllByTestId('ws-style-swatch')).toHaveLength(15);
  });

  it('removing a chip or Clear is the explicit edit that sends preferences; the answer is used', async () => {
    let stored: object = PREFS;
    serve(
      { project: () => wsProject({ settings: { room_type: 'living', preferences: PREFS } }) },
      {
        [`PATCH ${PATCH}`]: (opts) => {
          const settings = (opts!.body as { settings: { preferences?: object } }).settings;
          if (settings.preferences) stored = settings.preferences;
          return Promise.resolve(
            wsProject({ settings: { ...settings, preferences: stored as typeof PREFS } }),
          );
        },
      },
    );
    await openProject();
    await openMore();
    await press(screen.getByTestId('ws-fine-toggle'));
    await press(screen.getByRole('button', { name: 'Remove light oak' }));
    const first = patches()[0]!;
    expect(first.room_type).toBe('living');
    const sent = first.preferences as typeof PREFS;
    expect({ ...sent, updated_at: 'x' }).toEqual({
      ...PREFS,
      liked_materials: ['cane'],
      updated_at: 'x',
    });
    expect(sent.updated_at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(screen.queryByRole('button', { name: 'Remove light oak' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove cane' })).toBeTruthy();

    await press(screen.getByRole('button', { name: 'Clear' }));
    const cleared = patches()[1]!.preferences as typeof PREFS;
    expect({ ...cleared, updated_at: 'x' }).toEqual({
      liked_styles: [],
      disliked_styles: [],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
      updated_at: 'x',
    });
    expect(screen.getByText('Tatva learns from the concepts you keep')).toBeTruthy();
  });

  it('Vastu: the switch saves settings.vastu and the panel shows the returned lines and footer', async () => {
    jest.useFakeTimers();
    let lines = ['Keep the pooja corner in the north-east.'];
    serve(
      { project: wsProject({ room_type: 'pooja', settings: { room_type: 'pooja' } }) },
      {
        [`PATCH ${PATCH}`]: (opts) => {
          const settings = (opts!.body as { settings: { vastu?: 'on' | 'off' } }).settings;
          return Promise.resolve(
            wsProject({
              settings,
              vastu: settings.vastu === 'on' ? { lines, footer: FOOTER } : null,
            }),
          );
        },
      },
    );
    await openProject();
    await openMore();
    await press(screen.getByTestId('ws-fine-toggle'));
    const toggle = () => screen.getByRole('switch', { name: 'Show Vastu guidance (optional)' });
    expect(screen.queryByTestId('ws-vastu-panel')).toBeNull();
    await press(toggle());
    await debounce();
    expect(patches()[0]).toEqual({ room_type: 'pooja', vastu: 'on' });
    expect(screen.getByLabelText('Vastu guidance')).toBeTruthy();
    expect(screen.getByText('Keep the pooja corner in the north-east.')).toBeTruthy();
    expect(screen.getByText(FOOTER)).toBeTruthy();

    // A room type with no common guidance: the empty line, the footer, and Turn off.
    lines = [];
    await openChange();
    await press(screen.getByRole('radio', { name: 'Balcony' }));
    await debounce();
    expect(screen.getByText('No common Vastu guidance for this room type')).toBeTruthy();
    expect(screen.getByText(FOOTER)).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Turn off' }));
    await debounce();
    expect(patches().at(-1)).toEqual({ room_type: 'balcony', vastu: 'off' });
    expect(screen.queryByTestId('ws-vastu-panel')).toBeNull();
  });
});

describe('ARD 08 inspiration pictures on the phone', () => {
  const GET = `/workspace/projects/${WS_PROJECT}`;
  const REF = {
    id: wsId(201),
    file_id: wsId(221),
    role: 'style' as const,
    status: 'analysing' as const,
    analysis: null,
    created_at: '2026-11-24T10:00:00.000Z',
  };
  const tick = async (ms: number) => {
    act(() => {
      jest.advanceTimersByTime(ms);
    });
    await flush();
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('off: the Inspiration section is not rendered', async () => {
    serve({ project: wsProject({ references_state: 'off' }) });
    await openProject();
    expect(screen.queryByTestId('ws-refs')).toBeNull();
  });

  it('the one poller follows a reference being read and stops once it is ready', async () => {
    jest.useFakeTimers();
    let reads = 0;
    serve({
      project: () => {
        reads += 1;
        return wsProject({
          references_state: 'on',
          references: [reads < 3 ? REF : { ...REF, status: 'failed' as const }],
        });
      },
    });
    await openProject();
    await openMore();
    expect(screen.getByText('Inspiration (optional)')).toBeTruthy();
    expect(screen.getByText('Reading this picture')).toBeTruthy();
    await tick(2_000);
    expect(calls('GET', GET).filter(([p]) => p === GET)).toHaveLength(2);
    await tick(4_000);
    expect(calls('GET', GET).filter(([p]) => p === GET)).toHaveLength(3);
    expect(screen.getByText('We could not read this picture. It will not be used.')).toBeTruthy();
    await tick(60_000);
    expect(calls('GET', GET).filter(([p]) => p === GET)).toHaveLength(3);
  });

  it('Try again sends { retry: true } and the poller starts again', async () => {
    jest.useFakeTimers();
    const failed = wsProject({
      references_state: 'on',
      references: [{ ...REF, status: 'failed' }],
    });
    serve(
      { project: failed },
      {
        [`PATCH ${GET}/references/${REF.id}`]: () =>
          Promise.resolve(wsProject({ references_state: 'on', references: [REF] })),
      },
    );
    await openProject();
    await openMore();
    await press(screen.getByRole('button', { name: 'Try again' }));
    const patch = calls('PATCH', `${GET}/references/`);
    expect(patch).toHaveLength(1);
    expect(patch[0]![1]!.body).toEqual({ retry: true });
    expect(screen.getByText('Reading this picture')).toBeTruthy();
    await tick(2_000);
    expect(calls('GET', GET).filter(([p]) => p === GET)).toHaveLength(2);
  });

  it('Remove sends DELETE and the slot goes', async () => {
    const ready = wsProject({
      references_state: 'on',
      references: [{ ...REF, status: 'failed' }],
    });
    serve({ project: ready }, { [`DELETE ${GET}/references/${REF.id}`]: () => Promise.resolve() });
    await openProject();
    await openMore();
    await press(screen.getByRole('button', { name: 'Remove reference 1' }));
    expect(calls('DELETE', `${GET}/references/`)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Remove reference 1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add an inspiration photo' })).toBeTruthy();
  });

  it('the latest run used 2 references as words only: the line under Generate', async () => {
    serve({
      project: wsProject({
        runs: [
          wsRun({ status: 'done', stage: 'done', references_as_words: 2 }),
          wsRun({
            run_id: wsId(21),
            status: 'done',
            stage: 'done',
            references_as_words: 0,
            created_at: '2026-11-22T10:00:00.000Z',
          }),
        ],
      }),
    });
    await openProject();
    expect(screen.getByTestId('ws-generate-words-only').props.children).toBe(
      '2 references were used as words only',
    );
  });
});

describe('RR-5: chat first on the phone', () => {
  const done = () =>
    wsRun({
      run_id: wsId(20),
      status: 'done',
      stage: 'done',
      concept: 1,
      of: 1,
      concepts: [wsConcept(1)],
    });
  const checked = (name: string) =>
    (screen.getByRole('radio', { name }).props as { accessibilityState: { checked?: boolean } })
      .accessibilityState.checked;

  it('with a result and chat on, the sheet opens on Chat with the composer in the footer', async () => {
    serve({ project: wsProject({ chat_state: 'on', runs: [done()] }) });
    await openProject();
    expect(checked('Chat')).toBe(true);
    expect(screen.getByTestId('ws-chat-composer')).toBeTruthy();
    expect(screen.getByTestId('ws-chat-input')).toBeTruthy();
    expect(screen.queryByTestId('ws-generate-bar')).toBeNull();
    expect(
      screen.getByText(
        'Keep improving this design by chatting. Each message makes a new version from the one on screen.',
      ),
    ).toBeTruthy();
    // Settings is one tap away, with Generate back in the footer.
    await press(screen.getByRole('radio', { name: 'Settings' }));
    expect(checked('Settings')).toBe(true);
    expect(screen.getByTestId('ws-generate-bar')).toBeTruthy();
    expect(screen.queryByTestId('ws-chat-composer')).toBeNull();
  });

  it('before any result the sheet opens on Settings (today)', async () => {
    serve({ project: wsProject({ chat_state: 'on' }) });
    await openProject();
    expect(checked('Settings')).toBe(true);
    expect(screen.getByTestId('ws-generate-bar')).toBeTruthy();
    // Chat still works one tap away, with the composer in the footer.
    await press(screen.getByRole('radio', { name: 'Chat' }));
    expect(screen.getByTestId('ws-chat-composer')).toBeTruthy();
  });

  it('while chat is not set up: Settings first and the one-piece chat (today)', async () => {
    serve({ project: wsProject({ chat_state: 'not_set_up', runs: [done()] }) });
    await openProject();
    expect(checked('Settings')).toBe(true);
    expect(screen.getByTestId('ws-generate-bar')).toBeTruthy();
    await press(screen.getByRole('radio', { name: 'Chat' }));
    expect(screen.getByTestId('ws-chat-not-set-up')).toBeTruthy();
    expect(screen.getByTestId('ws-generate-bar')).toBeTruthy();
  });

  it('the composer sends the version on screen; the words typed stay across tabs', async () => {
    const v1 = wsVersion(1, { kind: 'original', made_with_ai: false, is_current: true });
    serve(
      {
        project: wsProject({
          chat_state: 'on',
          versions: [v1],
          current_version_id: v1.id,
          runs: [done()],
        }),
      },
      { [`POST /workspace/projects/${WS_PROJECT}/turns`]: () => new Promise(() => undefined) },
    );
    await openProject();
    fireEvent.changeText(screen.getByTestId('ws-chat-input'), 'Make the sofa beige');
    await press(screen.getByRole('radio', { name: 'Settings' }));
    await press(screen.getByRole('radio', { name: 'Chat' }));
    expect(screen.getByTestId('ws-chat-input').props.value).toBe('Make the sofa beige');
    await press(screen.getByTestId('ws-chat-send'));
    const sent = calls('POST', `/workspace/projects/${WS_PROJECT}/turns`);
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]!.body).toMatchObject({ text: 'Make the sofa beige' });
  });

  it('a picture in the thread shows that version on the canvas', async () => {
    const v1 = wsVersion(1, { kind: 'original', made_with_ai: false, is_current: true });
    const v2 = wsVersion(2, { kind: 'ai_edit', source_version_id: v1.id });
    serve({
      project: wsProject({
        chat_state: 'on',
        versions: [v1, v2],
        current_version_id: v1.id,
        runs: [done()],
        turns: [
          wsTurn(1, { role: 'member', text: 'Make the sofa beige' }),
          wsTurn(2, {
            status: 'done',
            intent: {
              kind: 'edit',
              target: { label: 'sofa' },
              change: 'beige',
              edit_kind: 'colour',
            } as never,
            action: { kind: 'edit', version_id: v2.id },
          }),
        ],
      }),
    });
    await openProject();
    expect(screen.getByRole('button', { name: 'Compare with original' })).toBeTruthy();
    // RR-6: the first design after the original photo is "Version 1" (the strip says the same).
    await press(screen.getByTestId('ws-chat-picture'));
    expect(screen.getByRole('button', { name: 'Compare with previous' })).toBeTruthy();
  });
});

describe('RR-6, RR-7, RR-8 on the project screen', () => {
  const roomOptions = {
    budget_band: null,
    wall_facing: null,
    vastu: null,
  };

  it('RR-8: the budget band is saved and the next Generate carries it; nothing else changes', async () => {
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}/room-options`]: () => Promise.resolve(roomOptions),
        [`PATCH /workspace/projects/${WS_PROJECT}/room-options`]: (o) =>
          Promise.resolve({ ...roomOptions, ...(o?.body as object) }),
        [`POST /workspace/projects/${WS_PROJECT}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    await openMore();
    expect(screen.getByText('Budget (optional)')).toBeTruthy();
    expect(screen.queryByText(/₹|rupee|lakh/i)).toBeNull();
    await press(screen.getByRole('radio', { name: 'Mid' }));
    expect(calls('PATCH', `/workspace/projects/${WS_PROJECT}/room-options`)[0]![1]!.body).toEqual({
      budget_band: 'mid',
    });
    await press(screen.getByRole('button', { name: 'Generate' }));
    const body = calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)[0]![1]!.body as {
      budget_band?: string;
    };
    expect(body.budget_band).toBe('mid');
  });

  it('RR-6: "Use this version" on the strip restores the selected version (no copy is made)', async () => {
    const photo = wsVersion(1, { kind: 'original', made_with_ai: false, run_id: null });
    const a = wsVersion(2);
    const b = wsVersion(3);
    serve(
      {
        project: wsProject({ versions: [photo, a, b], current_version_id: a.id }),
      },
      {
        [`POST /rooms/versions/${b.id}/restore`]: () =>
          Promise.resolve({
            project_id: WS_PROJECT,
            project_title: 'Room',
            current_version_id: b.id,
            items: [photo, a, { ...b, is_current: true }],
          }),
      },
    );
    await openProject();
    await press(screen.getByRole('button', { name: 'Version 2' }));
    expect(screen.getByText('Selected: Version 2')).toBeTruthy();
    await press(screen.getByTestId('ws-version-use'));
    const restores = calls('POST', `/rooms/versions/${b.id}/restore`);
    expect(restores).toHaveLength(1);
    expect(restores[0]![1]!.body).toEqual({ expected_current_version_id: a.id });
    expect(calls('POST', '/rooms/versions/')).toHaveLength(1);
    expect(screen.getByText('Selected: Version 2, In use')).toBeTruthy();
  });
});

describe('T2-4: what Tatva understands and needs to know', () => {
  it('a finished reading shows both parts before Generate, outside More options', async () => {
    serve(
      { project: wsProject({ reading: wsReading() }) },
      {
        [`GET /workspace/projects/${WS_PROJECT}/room-options`]: () =>
          Promise.resolve({ budget_band: null, wall_facing: null, vastu: null }),
      },
    );
    await openProject();
    expect(screen.getByText('What Tatva understands')).toBeTruthy();
    expect(screen.getByText('What Tatva needs to know')).toBeTruthy();
    expect(screen.getByTestId('need-budget')).toBeTruthy();
    expect(screen.getAllByTestId('reading-panel')).toHaveLength(1);
    await openMore();
    // The reading is not shown a second time inside More options.
    expect(screen.getAllByTestId('reading-panel')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Generate' })).toBeTruthy();
  });

  it('an older server (no room options) asks no budget; an older reading stays in More options', async () => {
    serve({ project: wsProject({ reading: wsReading({ v3: null, can_retry: true }) }) });
    await openProject();
    expect(screen.queryByText('What Tatva understands')).toBeNull();
    expect(screen.queryByTestId('ws-needs')).toBeNull();
    await openMore();
    expect(screen.getByText('Your room')).toBeTruthy();
  });
});

describe('T2 lock elements: Keep parts and redesign the rest', () => {
  const v = wsVersion(1);
  const LOCKS = `/workspace/projects/${WS_PROJECT}/locks`;
  const lockAnswer = (elements: string[], regenerate_available = true) => ({
    source_version_id: elements.length ? v.id : null,
    locks: elements.map((element) => ({ element, source_version_id: v.id })),
    regenerate_available,
    updated_at: elements.length ? '2026-11-27T08:00:00.000Z' : null,
  });
  const generated = () =>
    wsProject({
      runs: [
        wsRun({
          run_id: wsId(20),
          status: 'done',
          stage: 'done',
          concept: 1,
          of: 1,
          concepts: [wsConcept(1, false, { version_id: v.id })],
        }),
      ],
      versions: [v],
    });

  it('shows the saved locks as a Kept line, and Redesign the rest posts the Generate body once', async () => {
    serve(
      { project: generated() },
      {
        [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer(['bed', 'walls'])),
        [`POST ${LOCKS}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    expect(screen.getByTestId('ws-kept-line').props.children).toBe('Kept: bed, walls');
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-keep-parts-open'));
    expect(screen.getByTestId('ws-keep-parts')).toBeTruthy();
    await press(screen.getByTestId('ws-lock-redesign'));
    // The picks were already saved on this design: no PUT, one POST to the lock route.
    expect(calls('PUT', LOCKS)).toHaveLength(0);
    const posts = calls('POST', `${LOCKS}/generations`);
    expect(posts).toHaveLength(1);
    const [, opts] = posts[0]!;
    expect(opts!.body).toEqual({ settings: { concepts: 1 }, concepts: 1, regenerate: true });
    expect(opts!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls('POST', `/workspace/projects/${WS_PROJECT}/generations`)).toHaveLength(0);
    // The run shows like any run, and the sheet closed.
    expect(screen.queryByTestId('ws-keep-parts')).toBeNull();
    expect(screen.getByTestId('ws-stage-line').props.children).toBe('Waiting to start');
  });

  it('new picks are saved with PUT for the shown version before the run', async () => {
    serve(
      { project: generated() },
      {
        [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer([])),
        [`PUT ${LOCKS}`]: (o) =>
          Promise.resolve(
            lockAnswer((o!.body as { locks: { element: string }[] }).locks.map((l) => l.element)),
          ),
        [`POST ${LOCKS}/generations`]: () =>
          Promise.resolve(wsRun({ run_id: wsId(21), status: 'queued', stage: 'queued' })),
      },
    );
    await openProject();
    expect(screen.queryByTestId('ws-kept-line')).toBeNull();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-keep-parts-open'));
    await press(screen.getByTestId('ws-lock-sofa'));
    await press(screen.getByTestId('ws-lock-redesign'));
    const [, put] = calls('PUT', LOCKS)[0]!;
    expect(put!.body).toEqual({ locks: [{ element: 'sofa', source_version_id: v.id }] });
    expect(calls('POST', `${LOCKS}/generations`)).toHaveLength(1);
    // The PUT answered before the POST was sent.
    const order = mockRequest.mock.calls
      .map(([path, o]) => `${o?.method ?? 'GET'} ${path}`)
      .filter((k) => k.startsWith('PUT') || k.includes('/locks/generations'));
    expect(order).toEqual([`PUT ${LOCKS}`, `POST ${LOCKS}/generations`]);
  });

  it('a 503 not_set_up from the lock route stays in the sheet; Generate still works', async () => {
    serve(
      { project: generated() },
      {
        [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer(['bed'])),
        [`POST ${LOCKS}/generations`]: () =>
          Promise.reject(new ApiError('AI_DISABLED', 503, 'r', { reason: 'not_set_up' })),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-keep-parts-open'));
    await press(screen.getByTestId('ws-lock-redesign'));
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(
      'Redesigning around kept parts is not switched on yet. Your kept parts are saved.',
    );
    expect(isDisabled(screen.getByTestId('ws-lock-redesign'))).toBe(true);
    expect(generateLine()).not.toBe('Not set up yet');
  });

  it('a 400 no_locks is said in plain words', async () => {
    serve(
      { project: generated() },
      {
        [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer(['bed'])),
        [`POST ${LOCKS}/generations`]: () =>
          Promise.reject(
            new ApiError('VALIDATION_FAILED', 400, 'r', {
              issues: [{ path: '$.locks', rule: 'no_locks' }],
            }),
          ),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-keep-parts-open'));
    await press(screen.getByTestId('ws-lock-redesign'));
    expect(screen.getByTestId('ws-lock-message').props.children).toBe(
      'No parts are saved to keep yet. Tick at least one part and try again.',
    );
  });

  it('a 429 from the lock route shows the use limit as Generate does', async () => {
    serve(
      { project: generated() },
      {
        [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer(['bed'])),
        [`POST ${LOCKS}/generations`]: () =>
          Promise.reject(
            new ApiError('AI_LIMIT_REACHED', 429, 'r', { reset_at: '2026-11-26T00:00:00.000Z' }),
          ),
      },
    );
    await openProject();
    await press(screen.getByTestId('ws-more'));
    await press(screen.getByTestId('ws-keep-parts-open'));
    await press(screen.getByTestId('ws-lock-redesign'));
    expect(screen.getByTestId('ws-lock-message').props.children).toMatch(/^No uses left until/);
    expect(isDisabled(screen.getByTestId('ws-lock-redesign'))).toBe(true);
    expect(screen.getByTestId('ws-limit')).toBeTruthy();
  });

  it('an older server (no locks route) shows nothing new', async () => {
    serve({ project: generated() });
    await openProject();
    expect(screen.queryByTestId('ws-kept-line')).toBeNull();
    await press(screen.getByTestId('ws-more'));
    expect(screen.queryByTestId('ws-keep-parts-open')).toBeNull();
  });

  it('the original photo has no Keep parts entry', async () => {
    serve({ project: wsProject() }, { [`GET ${LOCKS}`]: () => Promise.resolve(lockAnswer([])) });
    await openProject();
    expect(screen.queryByTestId('ws-keep-parts-open')).toBeNull();
  });

  it('offline: the cached copy shows no Keep parts entry and asks nothing', async () => {
    mockCache.set(`ws:project:${WS_PROJECT}`, generated());
    serve(
      {},
      {
        [`GET /workspace/projects/${WS_PROJECT}`]: () =>
          Promise.reject(new NetworkError('r', false)),
      },
    );
    await openProject();
    expect(calls('GET', LOCKS)).toHaveLength(0);
    expect(screen.queryByTestId('ws-keep-parts-open')).toBeNull();
  });
});
