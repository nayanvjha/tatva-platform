import { act, fireEvent, screen } from '@testing-library/react-native';
import type { RedesignVersion, RedesignVersionList } from '@tatva/contracts';
import { RedesignVersions } from '@/components/ai/RedesignVersions';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { show } from '@/lib/testing/fixtures';

// EC-011 versions of a redesign (spec EC-R-10). Tests live outside src/app (expo-router routes).

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    push: (p: string) => {
      mockPush(p);
    },
    replace: jest.fn(),
    back: jest.fn(),
  },
}));
jest.mock('@/lib/session/store', () => ({
  sessionStore: { get: () => Promise.resolve('token') },
}));

const PROJECT = '00000000-0000-4000-8000-0000000000d1';
const PHOTO = '00000000-0000-4000-8000-0000000000f1';
const id = (n: number) => `00000000-0000-4000-8000-00000000020${n}`;
const file = (n: number) => `00000000-0000-4000-8000-00000000030${n}`;

const version = (n: number, over: Partial<RedesignVersion> = {}): RedesignVersion => ({
  id: id(n),
  project_id: PROJECT,
  number: n,
  kind: n === 1 ? 'original' : 'ai_redesign',
  file_id: n === 1 ? PHOTO : file(n),
  original_file_id: PHOTO,
  made_with_ai: n !== 1,
  run_id: null,
  source_version_id: null,
  note: null,
  is_current: false,
  created_at: '2026-11-16T06:00:00.000Z',
  ...over,
});

const timeline = (current: number, count = 3): RedesignVersionList => ({
  project_id: PROJECT,
  project_title: 'Room redesign',
  current_version_id: id(current),
  items: Array.from({ length: count }, (_, i) => version(i + 1, { is_current: i + 1 === current })),
});

const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
const flush = async (n = 10) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
  await flush();
};

/** A tiny server: the current pointer moves on restore unless the caller's view is stale. */
function serve(start = 3) {
  let current = start;
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (key === `GET /rooms/projects/${PROJECT}/versions`)
      return Promise.resolve(timeline(current));
    const restore = /^POST \/rooms\/versions\/(.+)\/restore$/.exec(key);
    if (restore) {
      const body = opts?.body as { expected_current_version_id: string | null };
      if (body.expected_current_version_id !== id(current)) {
        return Promise.reject(new ApiError('DESIGN_VERSION_CONFLICT', 409, 'x', {}));
      }
      current = Number(restore[1]!.slice(-1));
      return Promise.resolve(timeline(current));
    }
    const patch = /^PATCH \/rooms\/versions\/(.+)$/.exec(key);
    if (patch) {
      const n = Number(patch[1]!.slice(-1));
      const note = (opts?.body as { note: string }).note;
      return Promise.resolve(version(n, { note: note || null, is_current: n === current }));
    }
    if (key.startsWith('POST /rooms/versions/') && key.endsWith('/duplicate')) {
      return Promise.resolve({
        ...timeline(1, 1),
        project_id: '00000000-0000-4000-8000-0000000000d2',
      });
    }
    return Promise.reject(new Error(`unexpected ${key}`));
  });
  return { moveElsewhere: (n: number) => (current = n) };
}

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
});

describe('EC-R-10 versions (EC-011)', () => {
  it('shows every version, the current one selected, with before and after and Tatva AI labels', async () => {
    serve(3);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    expect(screen.getByRole('button', { name: 'Version 1, Your photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Version 2, Tatva AI design' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Version 3, Tatva AI design, Current, selected' }),
    ).toBeTruthy();
    expect(screen.getByRole('adjustable', { name: 'Before and after divider' })).toBeTruthy();
    expect(screen.getByText('Made with Tatva AI')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This is the current version' })).toBeTruthy();
  });

  it('make current, then undo and redo, each sending the pointer it saw', async () => {
    serve(3);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Version 1, Your photo');
    // The photo itself has no before and after.
    expect(screen.queryByRole('adjustable')).toBeNull();
    await press('Make this the current version');
    expect(calls('POST', `/rooms/versions/${id(1)}/restore`)[0]![1]!.body).toEqual({
      expected_current_version_id: id(3),
    });
    expect(screen.getByRole('button', { name: /Version 1, Your photo, Current/ })).toBeTruthy();
    await press('Undo');
    expect(calls('POST', `/rooms/versions/${id(3)}/restore`)[0]![1]!.body).toEqual({
      expected_current_version_id: id(1),
    });
    expect(
      screen.getByRole('button', { name: /Version 3, Tatva AI design, Current/ }),
    ).toBeTruthy();
    await press('Redo');
    expect(calls('POST', `/rooms/versions/${id(1)}/restore`)).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Version 1, Your photo, Current/ })).toBeTruthy();
  });

  it('if another device moved the current version, it says so and shows the latest', async () => {
    const srv = serve(3);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    srv.moveElsewhere(2);
    await press('Version 1, Your photo');
    await press('Make this the current version');
    expect(
      screen.getByText(
        'This design changed on another device. Here is the latest; nothing was changed.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Version 2, Tatva AI design, Current/ }),
    ).toBeTruthy();
    const undo = screen.getByRole('button', { name: 'Undo' }).props as {
      accessibilityState?: { disabled?: boolean };
    };
    expect(undo.accessibilityState?.disabled).toBe(true);
  });

  it('compare puts two versions side by side', async () => {
    serve(3);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Compare two versions');
    expect(screen.getByText('Pick another version to see them side by side.')).toBeTruthy();
    await press('Version 2, Tatva AI design');
    expect(screen.getAllByText('Version 3, Tatva AI design')).toHaveLength(1);
    expect(screen.getAllByText('Version 2, Tatva AI design')).toHaveLength(1);
    expect(screen.queryByRole('adjustable')).toBeNull();
    await press('Stop comparing');
    expect(screen.getByRole('adjustable')).toBeTruthy();
  });

  it('saves a note on the selected version, and copies it to a new project', async () => {
    serve(3);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    fireEvent.changeText(screen.getByLabelText('Your note'), ' Mum likes this one ');
    await press('Save note');
    expect(calls('PATCH', `/rooms/versions/${id(3)}`)[0]![1]!.body).toEqual({
      note: 'Mum likes this one',
    });
    expect(screen.getByText('Note saved')).toBeTruthy();
    await press('Copy to a new project');
    expect(calls('POST', `/rooms/versions/${id(3)}/duplicate`)).toHaveLength(1);
    expect(mockPush).toHaveBeenCalledWith('/ai/versions/00000000-0000-4000-8000-0000000000d2');
  });

  it('a failed load offers Try again', async () => {
    mockRequest.mockRejectedValueOnce(new Error('offline'));
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    expect(
      screen.getByText("Couldn't load your versions. Check your connection and try again."),
    ).toBeTruthy();
    serve(3);
    await press('Try again');
    expect(screen.getByRole('button', { name: /Version 3/ })).toBeTruthy();
  });
});
