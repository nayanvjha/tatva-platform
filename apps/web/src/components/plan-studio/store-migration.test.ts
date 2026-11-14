import type { Lock } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  conversationKey,
  DRAFT_KEY,
  newDraft,
  readDraft,
  readPlanConversation,
  readPlanLocks,
  writeDraft,
  writePlanConversation,
  writePlanLocks,
} from './conversation/draft-store';
import { PLAN_MODE_KEY } from './prefs';
import { openProjectDb, STORES } from './project-db';
import {
  LEGACY_CONVERSATION_PREFIX,
  LEGACY_DRAFT_KEY,
  listPlans,
  listVersions,
  loadPlan,
  loadRawPlan,
  MIGRATED_KEY,
  openProjectStore,
  resetProjectStoreForTests,
  savePlan,
} from './store';
import { type MemoryStorage, useMemoryWindow } from './store-test-utils';

/**
 * BF-080 item 3: the one-time move from localStorage into IndexedDB. Plans, versions, BF-020's
 * conversation and draft keys (with BF-070's locks) are copied and read back; the originals stay;
 * the mode is never moved; a damaged plan stays in localStorage and is reported once.
 */

const AT = '2026-11-14T10:00:00.000Z';
const lock: Lock = {
  id: 'lock-1',
  kind: 'outer_walls',
  label: 'Keep the outside walls',
  quote: null,
  created_at: AT,
};
const turns = [
  { id: 't1', at: AT, from: 'person' as const, text: 'A 3BHK house' },
  { id: 't2', at: AT, from: 'person' as const, text: 'keep the outside walls' },
];

let ls: MemoryStorage;

/** What an older Tatva left in localStorage. */
function seedLegacy() {
  const a = createBlankPlan('Flat 12B');
  const b = createBlankPlan('House');
  ls.setItem('tatva.plans.plan.v1.pa', JSON.stringify(a));
  ls.setItem('tatva.plans.plan.v1.pb', JSON.stringify(b));
  ls.setItem('tatva.plans.plan.v1.bad', '{"schema":"plan-2"');
  ls.setItem(
    'tatva.plans.index.v1',
    JSON.stringify([
      { id: 'pa', name: 'Flat 12B', updated_at: '2026-11-10T10:00:00.000Z', rooms: 0 },
      { id: 'pb', name: 'House', updated_at: '2026-11-12T10:00:00.000Z', rooms: 0 },
      { id: 'bad', name: 'Damaged', updated_at: '2026-11-11T10:00:00.000Z', rooms: 0 },
    ]),
  );
  ls.setItem(
    'tatva.plans.versions.v1.pa',
    JSON.stringify([
      { id: 'v2', label: 'After', at: '2026-11-10T12:00:00.000Z', scene: a },
      { id: 'v1', label: 'Before', at: '2026-11-10T11:00:00.000Z', scene: a },
    ]),
  );
  // BF-020 and BF-070 write through draft-store, which is still on localStorage before the move.
  expect(writePlanConversation('pa', { turns })).toBe(true);
  expect(writePlanLocks('pa', [lock])).toBe(true);
  expect(
    writeDraft({ ...newDraft('draft1'), conversation: { turns: [turns[0]!] }, locks: [lock] }),
  ).toBe(true);
  ls.setItem(PLAN_MODE_KEY, 'advanced');
}

beforeEach(() => {
  resetProjectStoreForTests();
  ls = useMemoryWindow();
});

describe('one-time move to IndexedDB (BF-080 item 3)', () => {
  it('copies plans, versions, conversations, locks and the draft, and keeps the originals', async () => {
    seedLegacy();
    const before = new Map(ls.keys().map((k) => [k, ls.getItem(k)]));
    const factory = new IDBFactory();
    const r = await openProjectStore({ factory });
    expect(r.backend).toBe('idb');

    // Plans and versions are in IndexedDB.
    const db = (await openProjectDb(factory))!;
    expect(await db.get('plans', 'pa')).toBeTruthy();
    expect(await db.get('plans', 'pb')).toBeTruthy();
    expect(await db.forPlan('versions', 'pa')).toHaveLength(2);
    expect(await db.get('design', 'pa')).toEqual({ turns, locks: [lock] });
    expect(await db.get('drafts', 'current')).toMatchObject({ id: 'draft1' });

    // Read back through the public functions.
    expect((await loadPlan('pa'))?.name).toBe('Flat 12B');
    expect((await listVersions('pa')).map((v) => v.label)).toEqual(['After', 'Before']);
    // BF-020's draft and conversation keys read back through draft-store.ts, unchanged names.
    expect(readPlanConversation('pa')!.turns).toEqual(turns);
    expect(readPlanLocks('pa')).toEqual([lock]);
    expect(readDraft()!.id).toBe('draft1');
    expect(readDraft()!.locks).toEqual([lock]);

    // The flag is set; every original localStorage entry is still there, unchanged.
    expect(ls.getItem(MIGRATED_KEY)).not.toBeNull();
    for (const [k, v] of before) expect(ls.getItem(k)).toBe(v);

    // The mode is untouched and no record has a mode field.
    expect(ls.getItem(PLAN_MODE_KEY)).toBe('advanced');
    for (const store of STORES)
      for (const row of await db.getAll<unknown>(store))
        expect(JSON.stringify(row)).not.toMatch(/"mode"\s*:/);
    db.close();
  });

  it('leaves a damaged plan in localStorage, readable and listed, and reports it once', async () => {
    seedLegacy();
    const factory = new IDBFactory();
    const r = await openProjectStore({ factory });
    expect(r.moveFailed).toEqual([{ id: 'bad', name: 'Damaged' }]);
    expect(JSON.parse(ls.getItem(MIGRATED_KEY)!).failed).toEqual(['bad']);
    expect(ls.getItem('tatva.plans.plan.v1.bad')).toBe('{"schema":"plan-2"');
    // Still listed, and its saved text can still be downloaded.
    expect((await listPlans()).map((p) => p.id)).toEqual(['pb', 'bad', 'pa']);
    expect(await loadPlan('bad')).toBeNull();
    expect(await loadRawPlan('bad')).toBe('{"schema":"plan-2"');

    // The next page load does not move again or show the note again.
    resetProjectStoreForTests();
    const again = await openProjectStore({ factory });
    expect(again.moveFailed).toEqual([]);
  });

  it('writes after the move go to IndexedDB, never to the old keys', async () => {
    seedLegacy();
    await openProjectStore({ factory: new IDBFactory() });
    const oldDraft = ls.getItem(LEGACY_DRAFT_KEY);
    const oldConv = ls.getItem(`${LEGACY_CONVERSATION_PREFIX}pa`);
    expect(writePlanConversation('pa', { turns: [turns[0]!] })).toBe(true);
    expect(writeDraft(newDraft('draft2'))).toBe(true);
    expect(readPlanConversation('pa')!.turns).toHaveLength(1);
    expect(readDraft()!.id).toBe('draft2');
    expect(ls.getItem(LEGACY_DRAFT_KEY)).toBe(oldDraft);
    expect(ls.getItem(`${LEGACY_CONVERSATION_PREFIX}pa`)).toBe(oldConv);
    expect(DRAFT_KEY).toBe(LEGACY_DRAFT_KEY);
    expect(conversationKey('pa')).toBe(`${LEGACY_CONVERSATION_PREFIX}pa`);
    await savePlan('pc', createBlankPlan('New'));
    expect(ls.getItem('tatva.plans.plan.v1.pc')).toBeNull();
  });

  it('falls back to localStorage unchanged when IndexedDB will not open', async () => {
    seedLegacy();
    const broken = {
      open() {
        throw new Error('private window');
      },
    } as unknown as IDBFactory;
    const r = await openProjectStore({ factory: broken });
    expect(r).toMatchObject({ backend: 'local', privateMode: true });
    expect(ls.getItem(MIGRATED_KEY)).toBeNull();
    expect((await loadPlan('pa'))?.name).toBe('Flat 12B');
    expect((await savePlan('pd', createBlankPlan('Kept'))).ok).toBe(true);
    expect(ls.getItem('tatva.plans.plan.v1.pd')).not.toBeNull();
    expect(readPlanConversation('pa')!.turns).toEqual(turns);
  });
});
