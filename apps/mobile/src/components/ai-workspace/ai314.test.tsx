import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  AUTO_STYLE_CARD,
  workspaceRoomTypeList,
  type AiStatus,
  type Me,
  type WorkspaceProject,
} from '@tatva/contracts';
import type * as Zod from 'zod';
import WorkspaceIndexRoute from '@/app/ai/workspace/index';
import WorkspaceProjectRoute from '@/app/ai/workspace/[projectId]';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { resetFeatures } from '@/lib/features';
import { emitConnection, show } from '@/lib/testing/fixtures';
import {
  WS_PROJECT,
  wsConcept,
  wsId,
  wsProject,
  wsRun,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';
import { UX_COPY, spineSteps } from './studio-ux';

// AI3-14: the Studio layout on the phone behind `features.studio_ux` (sheet tabs Design, Tatva AI,
// Spec, Checks; project steps on Design; extra starts on the home). Every project, run and version
// is a TEST FIXTURE in the contracts shape, not Tatva AI output.

type RequestOpts = { method?: string; body?: unknown; signal?: AbortSignal };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
const mockPush = jest.fn<void, unknown[]>();
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: jest.fn(),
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
  return { useAuth: () => mockAuth, useActiveRole: () => 'homeowner', NoContent: z.undefined() };
});
jest.mock('@/lib/offline-cache', () => ({
  readCache: () => Promise.resolve(null),
  writeCache: () => undefined,
  dropCache: () => undefined,
}));
jest.mock('@/lib/photo-intake', () => ({
  STILL_CHECKING_RETRY_MS: 5000,
  intakeStart: () => ({ kind: 'upload' }),
  intakePhoto: () => Promise.resolve(null),
  sampleAsPicked: () => Promise.resolve(null),
}));

type Flags = Record<string, 'on' | 'off' | 'not_set_up'>;
const BASE: Flags = {
  ai: 'on',
  ai_workspace: 'on',
  ai_redesign: 'on',
  sharing: 'on',
  design_exports: 'on',
};
const status: AiStatus = {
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
};

const notFound = () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r'));

function serve(flags: Flags, project: WorkspaceProject = saved()) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (key === 'GET /app/features')
      return Promise.resolve({
        flags: Object.fromEntries(
          Object.entries(flags).map(([k, s]) => [k, { state: s, missing: [] }]),
        ),
      });
    if (key === 'GET /ai/status') return Promise.resolve(status);
    if (key === 'GET /workspace/styles')
      return Promise.resolve({ items: [], auto: { ...AUTO_STYLE_CARD } });
    if (key === 'GET /workspace/room-types') return Promise.resolve(workspaceRoomTypeList());
    if (key.startsWith('GET /workspace/projects?') || key === 'GET /workspace/projects')
      return Promise.resolve({ items: [], next: null });
    if (key === `GET /workspace/projects/${WS_PROJECT}`) return Promise.resolve(project);
    // Spec, furniture, checks, statuses, memory and the rest: switched off here (404).
    return notFound();
  });
}

/** A project with its photo, one made design and one saved version (TEST FIXTURE). */
const saved = () =>
  wsProject({
    current_version_id: wsVersion(2).id,
    versions: [
      wsVersion(1, { kind: 'original', made_with_ai: false, run_id: null }),
      wsVersion(2, { is_current: true }),
    ],
    runs: [
      wsRun({
        status: 'done',
        stage: 'done',
        concept: null,
        of: 1,
        concepts: [wsConcept(1, true, { version_id: wsVersion(2).id })],
      }),
    ],
  });

const flush = async (n = 14) => {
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

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockParams = {};
  resetFeatures();
  emitConnection(true, true);
});

describe('AI3-14 project steps (pure)', () => {
  it('room first; the first step not done is next; spec and checks only with their tabs', () => {
    expect(
      spineSteps({ hasPhoto: true, designs: 0, saved: 0, spec: false, checks: true }).map((s) => [
        s.id,
        s.state,
      ]),
    ).toEqual([
      ['room', 'done'],
      ['designs', 'now'],
      ['saved', 'todo'],
      ['checks', 'todo'],
    ]);
  });
});

describe('AI3-14 phone sheet', () => {
  it("switch off: today's tabs and no project steps", async () => {
    serve({ ...BASE, studio_ux: 'off', validation_records: 'on' });
    await openProject();
    expect(screen.queryByTestId('ws-studio-steps')).toBeNull();
    expect(screen.queryByRole('radio', { name: UX_COPY.tabChecks })).toBeNull();
  });

  it('switch on: Design and Checks tabs, the steps read the project, a step opens Checks', async () => {
    serve({ ...BASE, studio_ux: 'on', validation_records: 'on' });
    await openProject();
    expect(screen.getByRole('radio', { name: UX_COPY.tabDesign })).toBeTruthy();
    expect(screen.getByRole('radio', { name: UX_COPY.tabChecks })).toBeTruthy();
    expect(screen.getByTestId('ws-studio-steps')).toBeTruthy();
    expect(screen.getByTestId('ws-step-room').props.accessibilityLabel).toBe(
      'Your room. Photo added. Done',
    );
    expect(screen.getByTestId('ws-step-designs').props.accessibilityLabel).toBe(
      'Designs. 1 made. Done',
    );
    expect(screen.getByTestId('ws-step-saved').props.accessibilityLabel).toBe(
      'Saved designs. 1 saved. Done',
    );
    await press(screen.getByTestId('ws-step-checks'));
    const checks = screen.getByRole('radio', { name: UX_COPY.tabChecks });
    expect(
      (checks.props as { accessibilityState: { checked?: boolean } }).accessibilityState.checked,
    ).toBe(true);
    expect(screen.queryByTestId('ws-studio-steps')).toBeNull();
  });

  it('switch on with checks off: no Checks tab and no checks step', async () => {
    serve({ ...BASE, studio_ux: 'on', validation_records: 'off' });
    await openProject();
    expect(screen.queryByRole('radio', { name: UX_COPY.tabChecks })).toBeNull();
    expect(screen.queryByTestId('ws-step-checks')).toBeNull();
    expect(screen.getByTestId('ws-studio-steps')).toBeTruthy();
  });
});

describe('AI3-14 phone home', () => {
  it('lists the room designer and moodboards only while their switches are on', async () => {
    serve({ ...BASE, studio_ux: 'on', design_canvas: 'on', collections: 'on' });
    show(<WorkspaceIndexRoute />);
    await flush();
    await press(screen.getByTestId('ws-start-sizes'));
    expect(mockPush).toHaveBeenLastCalledWith('/design/new');
    await press(screen.getByTestId('ws-start-boards'));
    expect(mockPush).toHaveBeenLastCalledWith('/boards');
  });

  it('shows no extra starts with the switch off, or with both starts switched off', async () => {
    serve({ ...BASE, studio_ux: 'off', design_canvas: 'on', collections: 'on' });
    show(<WorkspaceIndexRoute />);
    await flush();
    expect(screen.queryByTestId('ws-studio-starts')).toBeNull();
    resetFeatures();
    serve({ ...BASE, studio_ux: 'on', design_canvas: 'off', collections: 'off' });
    show(<WorkspaceIndexRoute />);
    await flush();
    expect(screen.queryByTestId('ws-studio-starts')).toBeNull();
  });
});
