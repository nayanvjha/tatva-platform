import { act, renderHook } from '@testing-library/react-native';
import type { WorkspaceProject } from '@tatva/contracts';
import { AppState, type AppStateStatus } from 'react-native';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { emitConnection } from '@/lib/testing/fixtures';
import { WS_PROJECT, wsEdit, wsId, wsProject, wsRun } from '@/lib/testing/workspace-fixtures';
import { DRAFT_DEBOUNCE_MS, projectCacheKey, useWorkspaceProject } from './workspace';

// ARD 04B: the one poller per open project (04B E.State, the web hook's contract). Every project
// and run below is a TEST FIXTURE, not AI output.

type RequestOpts = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
};
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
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

const PROJECT = WS_PROJECT;
const run = wsRun;
const project = wsProject;

let appStateHandler: ((s: AppStateStatus) => void) | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockCache.clear();
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler;
    return { remove: () => undefined };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};
const advance = async (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
};
const reads = () =>
  mockRequest.mock.calls.filter(([p, o]) => p === `/workspace/projects/${PROJECT}` && !o?.method)
    .length;

/** Serves the project reads from a function of the read number. */
function serve(next: (n: number) => WorkspaceProject | Error) {
  let n = 0;
  mockRequest.mockImplementation((path, opts) => {
    if (path === `/workspace/projects/${PROJECT}` && !opts?.method) {
      const v = next(n++);
      return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
    }
    if (path === `/workspace/projects/${PROJECT}` && opts?.method === 'PATCH')
      return Promise.resolve(project({ settings: (opts.body as { settings: object }).settings }));
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

describe('useWorkspaceProject poller (04B)', () => {
  it('polls at 2, 4, 8, 15, 15 s while one run is active and unchanged', async () => {
    serve(() => project({ runs: [run()] }));
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect(result.current.status).toBe('ready');
    expect(result.current.refresh).toBe('live');
    expect(reads()).toBe(1);
    for (const [ms, total] of [
      [2000, 2],
      [4000, 3],
      [8000, 4],
      [15000, 5],
      [15000, 6],
    ] as const) {
      await advance(ms - 1);
      expect(reads()).toBe(total - 1);
      await advance(1);
      expect(reads()).toBe(total);
    }
  });

  it('starts again from 2 s when the stage or concept changes, and stops when idle', async () => {
    serve((n) =>
      n < 3
        ? project({ runs: [run()] })
        : n === 3
          ? project({ runs: [run({ concept: 2 })] })
          : project({ runs: [run({ status: 'done', stage: 'done' })] }),
    );
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    await advance(2000);
    await advance(4000);
    expect(reads()).toBe(3);
    await advance(8000); // read 4: concept 2 (a change)
    expect(reads()).toBe(4);
    await advance(2000); // back to 2 s
    expect(reads()).toBe(5);
    expect(result.current.refresh).toBe('idle');
    await advance(60_000);
    expect(reads()).toBe(5);
  });

  it('sleeps in the background and reads at once when the app is active again', async () => {
    serve(() => project({ runs: [run()] }));
    renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect(reads()).toBe(1);
    act(() => appStateHandler?.('background'));
    await advance(60_000);
    expect(reads()).toBe(1);
    act(() => appStateHandler?.('active'));
    await flush();
    expect(reads()).toBe(2);
    await advance(2000);
    expect(reads()).toBe(3);
  });

  it('pauses while NetInfo says offline and resumes at once on reconnect', async () => {
    serve(() => project({ runs: [run()] }));
    renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    act(() => emitConnection(false, false));
    await advance(60_000);
    expect(reads()).toBe(1);
    act(() => emitConnection(true, true));
    await flush();
    expect(reads()).toBe(2);
  });

  it('aborts the read on unmount and sets no state after it', async () => {
    let seen: AbortSignal | undefined;
    mockRequest.mockImplementation((_p, opts) => {
      seen = opts?.signal;
      return new Promise(() => undefined);
    });
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    unmount();
    expect(seen?.aborted).toBe(true);
    await advance(60_000);
    expect(errors).not.toHaveBeenCalled();
  });

  it('stops after 5 failed reads in a row and Retry starts again', async () => {
    let fail = true;
    serve(() => (fail ? new NetworkError('r', false) : project()));
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    for (const ms of [2000, 4000, 8000, 15000]) await advance(ms);
    expect(reads()).toBe(5);
    expect(result.current.refresh).toBe('stopped');
    expect(result.current.status).toBe('failed');
    await advance(60_000);
    expect(reads()).toBe(5);
    fail = false;
    act(() => result.current.reload());
    await flush();
    expect(result.current.status).toBe('ready');
    expect(result.current.refresh).toBe('idle');
  });

  it('stops with "stalled" after 10 minutes without a stage change (nothing shown as finished)', async () => {
    serve(() => project({ runs: [run()] }));
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    for (let i = 0; i < 45; i += 1) await advance(15_000);
    expect(result.current.refresh).toBe('stalled');
    const before = reads();
    await advance(60_000);
    expect(reads()).toBe(before);
  });

  it('answers not found on a 404', async () => {
    serve(() => new ApiError('NOT_FOUND', 404, 'r'));
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect(result.current.status).toBe('not_found');
  });

  it('shows the cached copy read-only when the first read cannot reach the server', async () => {
    mockCache.set(projectCacheKey(PROJECT), project({ title: 'Cached room' }));
    serve(() => new NetworkError('r', false));
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect(result.current.status).toBe('ready');
    expect(result.current.project?.title).toBe('Cached room');
    expect(result.current.cachedAt).toBe('2026-11-23T09:00:00.000Z');
  });

  it('caches every good read', async () => {
    serve(() => project({ title: 'Fresh' }));
    renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect((mockCache.get(projectCacheKey(PROJECT)) as WorkspaceProject).title).toBe('Fresh');
  });

  it('saves the draft 800 ms after the last change, once', async () => {
    serve(() => project());
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    act(() => result.current.saveDraft({ room_type: 'living' }));
    await advance(400);
    act(() => result.current.saveDraft({ room_type: 'pooja' }));
    await advance(DRAFT_DEBOUNCE_MS - 1);
    const patches = () => mockRequest.mock.calls.filter(([, o]) => o?.method === 'PATCH');
    expect(patches()).toHaveLength(0);
    await advance(1);
    expect(patches()).toHaveLength(1);
    expect(patches()[0]![1]!.body).toEqual({ settings: { room_type: 'pooja' } });
    expect(result.current.save).toBe('saved');
  });

  it('ARD 09: keeps polling while an edit runs and stops when it is done; a new edit reads at once', async () => {
    let edits = [wsEdit({ status: 'queued', stage: 'queued' })];
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/workspace/projects/${PROJECT}` && !opts?.method)
        return Promise.resolve(project({ edits_state: 'on', edits }));
      if (path === `/workspace/projects/${PROJECT}/edits` && opts?.method === 'POST')
        return Promise.resolve({ edit_id: wsId(200), run_id: wsId(201) });
      if (path === `/workspace/projects/${PROJECT}/segments` && opts?.method === 'POST')
        return Promise.resolve({ run_id: wsId(230) });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    const { result } = renderHook(() => useWorkspaceProject(PROJECT));
    await flush();
    expect(result.current.refresh).toBe('live');
    edits = [wsEdit({ status: 'done', stage: 'done', result_version_id: wsId(82) })];
    await advance(2000);
    expect(reads()).toBe(2);
    expect(result.current.refresh).toBe('idle');
    await advance(60_000);
    expect(reads()).toBe(2);
    edits = [wsEdit({ status: 'running', stage: 'preparing_mask' })];
    let r: unknown;
    await act(async () => {
      r = await result.current.startEdit({
        base_version_id: wsId(81),
        kind: 'remove',
        instruction: 'remove the cushion',
        nonce: 'n'.repeat(32),
      });
    });
    await flush();
    expect(r).toEqual({ ok: true, data: { edit_id: wsId(200), run_id: wsId(201) } });
    expect(reads()).toBe(3);
    expect(result.current.refresh).toBe('live');
    await act(async () => {
      r = await result.current.startSegments({ version_id: wsId(81) });
    });
    expect(r).toEqual({ ok: true, data: { run_id: wsId(230) } });
  });
});
