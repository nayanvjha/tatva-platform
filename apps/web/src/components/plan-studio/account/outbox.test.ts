import { createBlankPlan } from '@tatva/design';
import { beforeEach, describe, expect, it } from 'vitest';
import { useMemoryWindow } from '../store-test-utils';
import {
  backoffMs,
  clearAllOutboxes,
  clearOutbox,
  MAX_SCENE_BYTES,
  outboxKeys,
  readOutbox,
  tooLarge,
  writeOutbox,
} from './outbox';

/** DS-010 task 8: latest only, backoff steps, the size guard, cleared on sign-out. */
let ls: ReturnType<typeof useMemoryWindow>;
beforeEach(() => {
  ls = useMemoryWindow();
  (globalThis as unknown as { localStorage: Storage }).localStorage = ls;
});

describe('outbox', () => {
  it('keeps only the newest scene per design', () => {
    writeOutbox('p1', {
      scene: createBlankPlan('First'),
      base_version: 1,
      at: '2026-11-16T10:00:00.000Z',
    });
    writeOutbox('p1', {
      scene: createBlankPlan('Second'),
      base_version: 1,
      at: '2026-11-16T10:01:00.000Z',
    });
    expect(readOutbox('p1')?.scene.name).toBe('Second');
    expect(outboxKeys(ls)).toEqual(['tatva.plans.outbox.v1.p1']);
    clearOutbox('p1');
    expect(readOutbox('p1')).toBeNull();
  });

  it('backs off 5 s, 15 s, 60 s, then every 60 s', () => {
    expect([0, 1, 2, 3, 9].map(backoffMs)).toEqual([5_000, 15_000, 60_000, 60_000, 60_000]);
  });

  it('refuses scenes over 2 MB', () => {
    const big = createBlankPlan('x'.repeat(10));
    expect(tooLarge(big)).toBe(false);
    const huge = { ...big, name: 'y'.repeat(MAX_SCENE_BYTES + 1) };
    expect(tooLarge(huge)).toBe(true);
  });

  it('sign-out clears every outbox entry', () => {
    writeOutbox('a', { scene: createBlankPlan('A'), base_version: 1, at: 't' });
    writeOutbox('b', { scene: createBlankPlan('B'), base_version: 2, at: 't' });
    ls.setItem('tatva.plans.other', '1');
    expect(clearAllOutboxes(ls)).toBe(2);
    expect(ls.keys()).toEqual(['tatva.plans.other']);
  });
});
