import type { Lock, PlanConversationTurn, PlanScene } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { beforeEach, describe, expect, it } from 'vitest';
import { conversationKey, readPlanConversation, readPlanLocks } from './conversation/draft-store';
import { createSaveQueue, DEVICE_STORE, type SaveStore } from './save-queue';
import { deviceRead, loadPlan, resetProjectStoreForTests, type SaveResult } from './store';
import { openFreshStore, useMemoryWindow } from './store-test-utils';

/**
 * BF-073 item 8: the save queue. One save in flight with only the latest state queued behind it;
 * a failing store returns its reason and Retry saves again once the store recovers; turns are
 * kept once, under BF-020's `tatva.plans.conversation.v1.<id>` (through `draft-store.ts`).
 */

const named = (name: string): PlanScene => ({ ...createBlankPlan(name), name });

function deferredStore() {
  const calls: string[] = [];
  const pending: ((r: SaveResult) => void)[] = [];
  let fail: SaveResult | null = null;
  const store: SaveStore = {
    savePlan: (_id, plan) => {
      calls.push(plan.name);
      return new Promise<SaveResult>((resolve) => pending.push(resolve));
    },
    saveLocks: () => true,
    saveTurns: () => true,
  };
  const settle = async () => {
    const next = pending.shift();
    next?.(fail ?? { ok: true, at: new Date().toISOString() });
    // Let the queue start the next job.
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return {
    store,
    calls,
    settle,
    failWith: (r: SaveResult | null) => (fail = r),
  };
}

const LOCK: Lock = {
  id: 'lk1',
  kind: 'outer_walls',
  label: 'Keep the outside walls',
  quote: null,
  created_at: '2026-11-16T00:00:00.000Z',
};

describe('save queue (BF-073)', () => {
  it('keeps one save in flight; the latest state waits and the ones it replaced are skipped', async () => {
    const d = deferredStore();
    const q = createSaveQueue(d.store);
    const a = q.saveProject('p1', { plan: named('A') });
    const b = q.saveProject('p1', { plan: named('B') });
    const c = q.saveProject('p1', { plan: named('C') });
    expect(d.calls).toEqual(['A']);
    expect(q.state()).toBe('saving');
    await d.settle();
    expect(d.calls).toEqual(['A', 'C']);
    await d.settle();
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(ra.ok && rb.ok && rc.ok).toBe(true);
    expect(d.calls).toEqual(['A', 'C']);
    expect(q.state()).toBe('saved');
  });

  it('a failing store returns its reason; Retry saves the latest state once the store recovers', async () => {
    const d = deferredStore();
    const q = createSaveQueue(d.store);
    const full: SaveResult = { ok: false, reason: 'Device storage is full.', code: 'quota' };
    d.failWith(full);
    const r1 = q.saveProject('p1', { plan: named('A') });
    await d.settle();
    expect(await r1).toEqual(full);
    expect(q.state()).toBe('failed');
    expect(q.latest()?.state.plan.name).toBe('A');
    d.failWith(null);
    const r2 = q.retry();
    expect(d.calls).toEqual(['A', 'A']);
    await d.settle();
    expect((await r2).ok).toBe(true);
    expect(q.state()).toBe('saved');
  });

  it('a store that throws, or will not keep the locks, is a failed save (never a lost promise)', async () => {
    const q1 = createSaveQueue({
      savePlan: () => Promise.reject(new Error('boom')),
      saveLocks: () => true,
      saveTurns: () => true,
    });
    expect((await q1.saveProject('p1', { plan: named('A') })).ok).toBe(false);
    const q2 = createSaveQueue({
      savePlan: () => Promise.resolve({ ok: true, at: 'now' }),
      saveLocks: () => false,
      saveTurns: () => true,
    });
    const r = await q2.saveProject('p1', { plan: named('A'), locks: [] });
    expect(r).toMatchObject({ ok: false, code: 'failed' });
  });

  describe('on the device store', () => {
    beforeEach(() => {
      resetProjectStoreForTests();
    });

    it('turns stored once: only under the conversation key, never in a design entry', async () => {
      const ls = useMemoryWindow();
      await openFreshStore();
      const q = createSaveQueue(DEVICE_STORE);
      const turn: PlanConversationTurn = {
        id: 't1',
        at: '2026-11-16T00:00:00.000Z',
        from: 'person',
        text: 'make the kitchen 1 ft wider',
      };
      const plan = named('Saved');
      const r = await q.saveProject('p9', { plan, locks: [LOCK], turns: [turn] });
      expect(r.ok).toBe(true);
      expect((await loadPlan('p9'))?.name).toBe('Saved');
      expect(readPlanConversation('p9')?.turns.map((t) => t.id)).toEqual(['t1']);
      expect(readPlanLocks('p9').map((l) => l.id)).toEqual(['lk1']);
      // The one entry holding turns is BF-020's key; no `tatva.plans.design.v1.<id>` exists.
      const stored = deviceRead(conversationKey('p9')) as Record<string, unknown>;
      expect(Array.isArray(stored.turns)).toBe(true);
      expect(deviceRead('tatva.plans.design.v1.p9')).toBeNull();
      expect(ls.keys().filter((k) => k.startsWith('tatva.plans.design.v1.'))).toEqual([]);
      for (const k of ls.keys()) {
        if (k === conversationKey('p9')) continue;
        expect(ls.getItem(k) ?? '').not.toContain('make the kitchen 1 ft wider');
      }
    });
  });
});
