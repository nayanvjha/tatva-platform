import { createBlankPlan } from '@tatva/design';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMemoryWindow } from '../store-test-utils';
import {
  accountSaveText,
  createAccountSync,
  SYNC_COPY,
  type AccountSaveState,
} from './account-sync';
import { readLink } from './link';
import { readOutbox } from './outbox';

/**
 * DS-010 (BF-081): the account copy of one design: saves on the schedule, 409 pauses with the
 * conflict state, both conflict choices, offline keeps the outbox, and the item 5 words.
 */
const PLAN = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const link = { moved_to: PLAN, project_id: null, version: 3, user_id: USER };

function detail(version: number, name = 'Home') {
  return {
    id: PLAN,
    title: name,
    current_version: version,
    status: 'user_edited',
    errors: 0,
    warnings: 0,
    updated_at: '2026-11-16T10:00:00.000Z',
    project_id: null,
    scene: createBlankPlan(name),
    findings: [],
    ladder: [],
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(responses: ((init: RequestInit | undefined, url: string) => Response)[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    return Promise.resolve(next ? next(init, url) : json(500, {}));
  }) as unknown as typeof fetch;
  const states: AccountSaveState[] = [];
  const sync = createAccountSync({
    planId: 'device-1',
    link,
    onState: (s) => states.push(s),
    fetcher,
    autosave: { debounceMs: 0, minGapMs: 0 },
  });
  return { sync, calls, states };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  const ls = useMemoryWindow();
  (globalThis as unknown as { localStorage: Storage }).localStorage = ls;
});

describe('account sync', () => {
  it('saves the newest scene with base_version and kind, then says "Saved to your account"', async () => {
    const { sync, calls, states } = setup([() => json(200, detail(4))]);
    sync.push(createBlankPlan('Edited'));
    await settle();
    expect(calls[0]!.url).toBe(`/api/v1/plans/${PLAN}`);
    const body = JSON.parse(calls[0]!.init?.body as string) as {
      base_version: number;
      kind: string;
    };
    expect(body.base_version).toBe(3);
    expect(body.kind).toBe('autosave');
    expect(states.at(-1)?.kind).toBe('saved');
    expect(accountSaveText(states.at(-1)!)).toBe('Saved to your account');
    expect(readLink('device-1')?.version).toBe(4);
    expect(readOutbox('device-1')).toBeNull();
    sync.dispose();
  });

  it('a 409 pauses saving in the conflict state; "Keep my changes" writes on top', async () => {
    const { sync, calls, states } = setup([
      () =>
        json(409, {
          error: { code: 'DESIGN_VERSION_CONFLICT', message: 'x', details: { current_version: 5 } },
        }),
      () => json(200, detail(5)),
      () => json(200, detail(6)),
    ]);
    sync.push(createBlankPlan('Mine'));
    await settle();
    expect(states.at(-1)).toEqual({ kind: 'conflict', current_version: 5 });
    expect(accountSaveText(states.at(-1)!)).toBe(SYNC_COPY.conflict);
    // Paused: another edit does not send anything.
    sync.push(createBlankPlan('Mine again'));
    await settle();
    expect(calls).toHaveLength(1);
    await sync.keepMine();
    await settle();
    const put = JSON.parse(calls[2]!.init?.body as string) as {
      base_version: number;
      scene: { name: string };
    };
    expect(put.base_version).toBe(5);
    expect(put.scene.name).toBe('Mine again');
    expect(states.at(-1)?.kind).toBe('saved');
    sync.dispose();
  });

  it('"Use the other version" returns the account scene and clears the outbox', async () => {
    const { sync, states } = setup([
      () =>
        json(409, {
          error: { code: 'DESIGN_VERSION_CONFLICT', message: 'x', details: { current_version: 7 } },
        }),
      () => json(200, detail(7, 'Theirs')),
    ]);
    sync.push(createBlankPlan('Mine'));
    await settle();
    const theirs = await sync.takeTheirs();
    expect(theirs?.name).toBe('Theirs');
    expect(readOutbox('device-1')).toBeNull();
    expect(readLink('device-1')?.version).toBe(7);
    expect(states.at(-1)?.kind).toBe('saved');
    sync.dispose();
  });

  it('offline keeps the scene in the outbox and says so', async () => {
    const fetcher = vi.fn(() =>
      Promise.reject(new TypeError('offline')),
    ) as unknown as typeof fetch;
    const states: AccountSaveState[] = [];
    const sync = createAccountSync({
      planId: 'device-1',
      link,
      onState: (s) => states.push(s),
      fetcher,
      autosave: { debounceMs: 0, minGapMs: 0 },
    });
    sync.push(createBlankPlan('Offline'));
    await settle();
    expect(states.at(-1)?.kind).toBe('offline');
    expect(accountSaveText(states.at(-1)!)).toBe(
      'Not saved yet. It will save when you are back online.',
    );
    expect(readOutbox('device-1')?.scene.name).toBe('Offline');
    sync.dispose();
  });

  it('the version limit stops autosave with the honest message', async () => {
    const { sync, states } = setup([
      () =>
        json(422, {
          error: { code: 'DESIGN_LIMIT_REACHED', message: 'x', details: { limit: 500 } },
        }),
    ]);
    sync.push(createBlankPlan('Many'));
    await settle();
    expect(states.at(-1)?.kind).toBe('limit');
    expect(SYNC_COPY.limit).toContain('500 saved versions');
    sync.dispose();
  });
});
