// @vitest-environment jsdom
import type { WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceProject, type WorkspaceProjectHook } from './useWorkspaceProject';

/**
 * ARD 04A E.State: the one poller per project. Every payload is a TEST FIXTURE shaped like
 * `GET /workspace/projects/:id`; no real API or AI is called.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = ID(1);

const run = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: ID(2),
  status: 'running',
  stage: 'generating',
  concept: 1,
  of: 3,
  error_code: null,
  use_returned: false,
  concepts: [],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-23T10:00:00.000Z',
  ...over,
});

const project = (runs: WorkspaceRun[]): WorkspaceProject => ({
  id: PROJECT,
  title: 'TEST FIXTURE room',
  room_type: 'auto',
  thumbnail_file_id: null,
  current_version_id: null,
  updated_at: '2026-11-23T10:00:00.000Z',
  last_opened_at: null,
  active_run: runs.some((r) => r.status === 'running' || r.status === 'queued'),
  settings: {},
  source_photo_set_id: ID(3),
  source_file_id: ID(4),
  versions: [],
  runs,
  references: [],
  references_state: 'off',
  turns: [],
  uses: {},
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 8 },
  edits_state: 'off',
  edits: [],
  edit_uses: {},
  segments: { state: 'off', run_id: null, version_id: null, items: [] },
  seed_supported: false,
  prompt_assist: false,
  reading: null,
  vastu: null,
});

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );

let host: HTMLDivElement;
let root: Root;
const seen: { hook: WorkspaceProjectHook | null } = { hook: null };

function Probe({ fetcher }: { fetcher: typeof fetch }) {
  const h = useWorkspaceProject(PROJECT, { fetcher });
  useEffect(() => {
    seen.hook = h;
  });
  return null;
}

const flush = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const reads = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.filter(
    (c) => !(c[1] as RequestInit | undefined)?.method || (c[1] as RequestInit).method === 'GET',
  ).length;

describe('useWorkspaceProject', () => {
  it('polls an active run at 2, 4, 8, 15, 15 s and stops when no run is active', async () => {
    let done = false;
    const fetcher = vi.fn(() =>
      json(200, project([done ? run({ status: 'done', stage: 'done' }) : run()])),
    );
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    expect(reads(fetcher)).toBe(1);
    expect(seen.hook!.refresh).toBe('live');
    for (const [ms, total] of [
      [2000, 2],
      [4000, 3],
      [8000, 4],
      [15000, 5],
      [15000, 6],
    ] as const) {
      await advance(ms - 1);
      expect(reads(fetcher)).toBe(total - 1);
      await advance(1);
      expect(reads(fetcher)).toBe(total);
    }
    done = true;
    await advance(15000);
    expect(seen.hook!.refresh).toBe('idle');
    const n = reads(fetcher);
    await advance(60000);
    expect(reads(fetcher)).toBe(n);
  });

  it('goes back to 2 s when the stage or concept count changes', async () => {
    let concept = 1;
    const fetcher = vi.fn(() => json(200, project([run({ concept })])));
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    await advance(2000);
    await advance(4000);
    expect(reads(fetcher)).toBe(3);
    concept = 2;
    await advance(8000);
    expect(reads(fetcher)).toBe(4);
    await advance(2000);
    expect(reads(fetcher)).toBe(5);
  });

  it('pauses while hidden and reads at once when visible again', async () => {
    const fetcher = vi.fn(() => json(200, project([run()])));
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    let state: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await advance(60000);
    expect(reads(fetcher)).toBe(1);
    state = 'visible';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    expect(reads(fetcher)).toBe(2);
    await advance(2000);
    expect(reads(fetcher)).toBe(3);
  });

  it('aborts on unmount and sets no state afterwards', async () => {
    let signal: AbortSignal | undefined;
    const fetcher = vi.fn((_u: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    act(() => root.render(createElement(Probe, { fetcher: fetcher as never })));
    await flush();
    act(() => root.unmount());
    expect(signal?.aborted).toBe(true);
    await advance(60000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    root = createRoot(host);
  });

  it('after 5 failed reads in a row it stops; Retry reads again; a 404 is not found', async () => {
    let fail = false;
    let gone = false;
    const fetcher = vi.fn(() =>
      gone
        ? json(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } })
        : fail
          ? json(503, {
              error: { code: 'UNAVAILABLE', message: 'x', details: {}, request_id: 'r' },
            })
          : json(200, project([run()])),
    );
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    fail = true;
    for (const ms of [2000, 4000, 8000, 15000, 15000]) await advance(ms);
    expect(seen.hook!.refresh).toBe('stopped');
    const n = reads(fetcher);
    await advance(60000);
    expect(reads(fetcher)).toBe(n);
    expect(seen.hook!.project).not.toBeNull();
    fail = false;
    act(() => seen.hook!.reload());
    await flush();
    expect(seen.hook!.refresh).toBe('live');
    gone = true;
    await advance(2000);
    expect(seen.hook!.status).toBe('not_found');
  });

  it('stops after 10 minutes of one run without a stage change (no fake completion)', async () => {
    const fetcher = vi.fn(() => json(200, project([run()])));
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    await advance(10 * 60 * 1000 + 15000);
    expect(seen.hook!.refresh).toBe('stalled');
    expect(seen.hook!.project?.runs[0]?.status).toBe('running');
  });

  it('saves the draft 800 ms after the last change; a newer change cancels the waiting one', async () => {
    const fetcher = vi.fn((_u: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? json(200, { ...project([]), settings: JSON.parse(init.body as string).settings })
        : json(200, project([])),
    );
    act(() => root.render(createElement(Probe, { fetcher: fetcher as never })));
    await flush();
    act(() => seen.hook!.saveDraft({ plants: 'some' }));
    await advance(500);
    act(() => seen.hook!.saveDraft({ plants: 'lush' }));
    expect(seen.hook!.save).toBe('pending');
    await advance(799);
    const patches = () => fetcher.mock.calls.filter((c) => c[1]?.method === 'PATCH');
    expect(patches()).toHaveLength(0);
    await advance(1);
    expect(patches()).toHaveLength(1);
    expect(JSON.parse((patches()[0]![1] as RequestInit).body as string)).toEqual({
      settings: { plants: 'lush' },
    });
    expect(seen.hook!.save).toBe('saved');
  });
});

describe('useWorkspaceProject: ARD 08 inspiration pictures', () => {
  const ref = (status: 'pending' | 'analysing' | 'ready' | 'failed') => ({
    id: ID(50),
    file_id: ID(51),
    role: 'style' as const,
    status,
    analysis: null,
    created_at: '2026-11-23T10:00:00.000Z',
  });
  const withRefs = (status: 'pending' | 'analysing' | 'ready' | 'failed'): WorkspaceProject => ({
    ...project([]),
    references_state: 'on',
    references: [ref(status)],
  });

  it('the one poller keeps reading while a picture is pending or analysing, then stops', async () => {
    let status: 'pending' | 'analysing' | 'ready' = 'pending';
    const fetcher = vi.fn(() => json(200, withRefs(status)));
    act(() => root.render(createElement(Probe, { fetcher: fetcher })));
    await flush();
    expect(seen.hook!.refresh).toBe('live');
    await advance(2000);
    expect(reads(fetcher)).toBe(2);
    status = 'analysing';
    await advance(4000);
    expect(reads(fetcher)).toBe(3);
    // The status changed: back to 2 s.
    await advance(2000);
    expect(reads(fetcher)).toBe(4);
    status = 'ready';
    await advance(4000);
    expect(seen.hook!.refresh).toBe('idle');
    const n = reads(fetcher);
    await advance(60000);
    expect(reads(fetcher)).toBe(n);
  });

  it('add, retry and remove go to the reference routes and restart the poller', async () => {
    let current: WorkspaceProject = { ...project([]), references_state: 'on' };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      const m = init?.method ?? 'GET';
      if (m === 'POST' && url.endsWith('/references')) {
        current = withRefs('pending');
        return json(201, current);
      }
      if (m === 'PATCH' && url.includes('/references/')) {
        current = withRefs('analysing');
        return json(200, current);
      }
      if (m === 'DELETE') {
        current = { ...current, references: [] };
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return json(200, current);
    });
    act(() => root.render(createElement(Probe, { fetcher: fetcher as unknown as typeof fetch })));
    await flush();
    expect(seen.hook!.refresh).toBe('idle');

    await act(async () => {
      await seen.hook!.addReference({ file_id: ID(51), role: 'style' });
    });
    await flush();
    const post = fetcher.mock.calls.find((c) => (c[1] as RequestInit)?.method === 'POST')!;
    expect(post[0]).toBe(`/api/v1/workspace/projects/${PROJECT}/references`);
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({
      file_id: ID(51),
      role: 'style',
    });
    expect(seen.hook!.project!.references).toHaveLength(1);
    expect(seen.hook!.refresh).toBe('live');

    await act(async () => {
      await seen.hook!.patchReference(ID(50), { retry: true });
    });
    const patch = fetcher.mock.calls.find((c) => (c[1] as RequestInit)?.method === 'PATCH')!;
    expect(patch[0]).toBe(`/api/v1/workspace/projects/${PROJECT}/references/${ID(50)}`);
    expect(JSON.parse((patch[1] as RequestInit).body as string)).toEqual({ retry: true });

    await act(async () => {
      await seen.hook!.removeReference(ID(50));
    });
    await flush();
    expect(seen.hook!.project!.references).toHaveLength(0);
    expect(seen.hook!.refresh).toBe('idle');
    // The settings draft never carries the pictures.
    expect(seen.hook!.draft).not.toHaveProperty('references');
  });

  it('ARD 09: an edit and the object search post their routes and keep the poller reading', async () => {
    const edit = (status: 'running' | 'done') => ({
      id: ID(80),
      base_version_id: ID(81),
      kind: 'colour' as const,
      scope: 'local' as const,
      instruction: 'TEST FIXTURE deep olive',
      status,
      stage: status === 'done' ? ('done' as const) : ('calling_provider' as const),
      run_id: ID(82),
      result_version_id: status === 'done' ? ID(83) : null,
      failure_code: null,
      use_returned: false,
      current_moved: false,
      created_at: '2026-11-24T10:00:00.000Z',
    });
    let current: WorkspaceProject = { ...project([]), edits_state: 'on' };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      const m = init?.method ?? 'GET';
      if (m === 'POST' && url.endsWith('/edits')) {
        current = { ...current, edits: [edit('running')] };
        return json(202, { edit_id: ID(80), run_id: ID(82) });
      }
      if (m === 'POST' && url.endsWith('/segments')) {
        current = {
          ...current,
          segments: { state: 'loading', run_id: ID(84), version_id: ID(81), items: [] },
        };
        return json(202, { run_id: ID(84) });
      }
      return json(200, current);
    });
    act(() => root.render(createElement(Probe, { fetcher: fetcher as unknown as typeof fetch })));
    await flush();
    expect(seen.hook!.refresh).toBe('idle');

    const body = {
      base_version_id: ID(81),
      kind: 'colour' as const,
      instruction: 'TEST FIXTURE deep olive',
      selection: { kind: 'box' as const, x: 0.1, y: 0.1, w: 0.2, h: 0.2, mode: 'paint' as const },
      nonce: 'TESTFIXTURENONCE0001',
    };
    await act(async () => {
      await seen.hook!.startEdit(body);
    });
    await flush();
    const post = fetcher.mock.calls.find((c) => String(c[0]).endsWith('/edits'))!;
    expect(post[0]).toBe(`/api/v1/workspace/projects/${PROJECT}/edits`);
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual(body);
    expect(seen.hook!.project!.edits[0]!.status).toBe('running');
    expect(seen.hook!.refresh).toBe('live');
    current = { ...current, edits: [edit('done')] };
    await advance(2000);
    expect(seen.hook!.project!.edits[0]!.status).toBe('done');
    expect(seen.hook!.refresh).toBe('idle');

    await act(async () => {
      await seen.hook!.startSegments({ version_id: ID(81) });
    });
    await flush();
    const seg = fetcher.mock.calls.find((c) => String(c[0]).endsWith('/segments'))!;
    expect(JSON.parse((seg[1] as RequestInit).body as string)).toEqual({ version_id: ID(81) });
    expect(seen.hook!.refresh).toBe('live');
    current = { ...current, segments: { ...current.segments, state: 'ready' } };
    await advance(2000);
    expect(seen.hook!.refresh).toBe('idle');
  });
});
