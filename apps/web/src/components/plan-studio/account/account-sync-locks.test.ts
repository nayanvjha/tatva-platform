import type { Lock } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMemoryWindow } from '../store-test-utils';
import { createAccountSync, type AccountSaveState } from './account-sync';

/** Scenario 2 W1.07: the editor's locks are reconciled with the server before each save. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const link = {
  moved_to: PLAN,
  project_id: null,
  version: 3,
  user_id: '22222222-2222-4222-8222-222222222222',
};
const at = '2026-11-30T06:00:00.000Z';
const lock = (id: string, label = 'Keep the outside walls'): Lock => ({
  id,
  kind: 'outer_walls',
  label,
  quote: null,
  created_at: at,
});
const view = (l: Lock, can_remove = true) => ({
  lock: l,
  added_by: 'You',
  can_remove,
  added_at: at,
});
const detail = (version: number) => ({
  id: PLAN,
  title: 'Home',
  current_version: version,
  status: 'user_edited',
  errors: 0,
  warnings: 0,
  updated_at: '2026-11-30T10:00:00.000Z',
  project_id: null,
  scene: createBlankPlan('Home'),
  findings: [],
  ladder: [],
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(route: (method: string, url: string, body: unknown) => Response) {
  const calls: string[] = [];
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.replace(`/api/v1/plans/${PLAN}`, '')}`);
    return Promise.resolve(route(method, url, init?.body ? JSON.parse(init.body as string) : null));
  }) as unknown as typeof fetch;
  const states: AccountSaveState[] = [];
  const received: Lock[][] = [];
  const sync = createAccountSync({
    planId: 'device-locks',
    link,
    onState: (s) => states.push(s),
    fetcher,
    autosave: { debounceMs: 0, minGapMs: 0 },
    onServerLocks: (l) => received.push(l),
  });
  return { sync, calls, states, received };
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const extras = (locks: Lock[]) => ({ locks, turns: [], requirements: null });

beforeEach(() => {
  (globalThis as unknown as { localStorage: Storage }).localStorage = useMemoryWindow();
});

describe('account sync locks (W1.07)', () => {
  it('adds a lock made here, keeps one it never saw, and hands that one to the editor', async () => {
    const theirs = lock('lock-theirs', 'Keep the Pooja room');
    const { sync, calls, received } = setup((method, url, body) => {
      if (url.endsWith('/locks') && method === 'GET') return json(200, { items: [view(theirs)] });
      if (url.endsWith('/locks') && method === 'POST') return json(201, view(body as Lock));
      return json(200, detail(4));
    });
    sync.push(createBlankPlan('Edited'), extras([lock('lock-mine')]));
    await settle();
    expect(calls).toEqual(['GET /locks', 'POST /locks', 'PUT ']);
    expect(received).toEqual([[theirs]]);
  });

  it('stops a lock this device knew only after the person removed it', async () => {
    let server = [view(lock('lock-1'))];
    const { sync, calls } = setup((method, url) => {
      if (url.endsWith('/locks') && method === 'GET') return json(200, { items: server });
      if (method === 'DELETE') {
        server = [];
        return new Response(null, { status: 204 });
      }
      return json(200, detail(4));
    });
    sync.push(createBlankPlan('One'), extras([lock('lock-1')]));
    await settle();
    sync.push(createBlankPlan('Two'), extras([]));
    await settle();
    expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual(['DELETE /locks/lock-1']);
  });

  it('shows the server’s sentence when a save would undo a kept lock', async () => {
    const message = 'This would move the Pooja room, which you asked to keep.';
    const { sync, states } = setup((method, url) => {
      if (url.endsWith('/locks')) return json(200, { items: [] });
      return json(409, {
        error: {
          code: 'PLAN_LOCKED',
          message: 'locked',
          details: { breaches: [{ lock_id: 'lock-1', kind: 'room', message }] },
          request_id: 'r',
        },
      });
    });
    sync.push(createBlankPlan('Moved'), extras([]));
    await settle();
    expect(states.at(-1)).toEqual({ kind: 'failed', reason: message, retrying: false });
  });
});
