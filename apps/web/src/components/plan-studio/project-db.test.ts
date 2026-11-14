import { applyPlanCommand, createBlankPlan, defaultLevel } from '@tatva/design';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, openProjectDb, STORES } from './project-db';
import {
  addVersion,
  deletePlan,
  deleteVersion,
  listPlans,
  listUnderlayImages,
  listVersions,
  loadPlan,
  loadRawPlan,
  MAX_VERSIONS,
  savePlan,
  saveUnderlayImage,
  storageAvailable,
} from './store';
import { openFreshStore, useMemoryWindow } from './store-test-utils';

/** BF-080: the IndexedDB store behind `store.ts` (fake-indexeddb, D-BF-0801). */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function traced(name: string) {
  const blank = createBlankPlan(name);
  return applyPlanCommand(
    { ...blank, origin: { kind: 'uploaded', variant: null, seed: null, edited: false } },
    {
      type: 'set_underlay',
      underlay: {
        file_name: 'plan.png',
        width_px: 100,
        height_px: 80,
        mm_per_px: 10,
        calibrated: false,
        opacity: 0.6,
      },
    },
  );
}

beforeEach(async () => {
  useMemoryWindow();
  const { result } = await openFreshStore();
  expect(result.backend).toBe('idb');
});

describe('project-db (BF-080 item 1)', () => {
  it('opens tatva-plans version 1 with the six stores', async () => {
    const factory = new IDBFactory();
    const db = await openProjectDb(factory);
    expect(db).not.toBeNull();
    const names = await new Promise<string[]>((resolve) => {
      const req = factory.open(DB_NAME, 1);
      req.onsuccess = () => {
        resolve([...req.result.objectStoreNames]);
        req.result.close();
      };
    });
    expect(names.sort()).toEqual([...STORES].sort());
    db!.close();
  });

  it('is null when IndexedDB is missing or will not open', async () => {
    expect(await openProjectDb(null)).toBeNull();
    const broken = {
      open() {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    expect(await openProjectDb(broken)).toBeNull();
  });

  it('gives up after the timeout when the database never answers', async () => {
    const silent = { open: () => ({}) } as unknown as IDBFactory;
    expect(await openProjectDb(silent, 20)).toBeNull();
  });
});

describe('the plan store on IndexedDB', () => {
  it('saves, lists, loads and deletes a plan', async () => {
    expect(storageAvailable()).toBe(true);
    expect((await savePlan('p1', createBlankPlan('Flat 12B'))).ok).toBe(true);
    expect((await savePlan('p2', createBlankPlan('House'))).ok).toBe(true);
    expect((await listPlans()).map((p) => p.name).sort()).toEqual(['Flat 12B', 'House']);
    expect((await loadPlan('p1'))?.name).toBe('Flat 12B');
    expect(JSON.parse((await loadRawPlan('p1'))!).name).toBe('Flat 12B');
    // Nothing went to localStorage.
    expect(window.localStorage.getItem('tatva.plans.plan.v1.p1')).toBeNull();
    await deletePlan('p1');
    expect((await listPlans()).map((p) => p.id)).toEqual(['p2']);
    expect(await loadPlan('p1')).toBeNull();
  });

  it('refuses an out-of-range plan and skips a damaged record', async () => {
    const bad = { ...createBlankPlan('Bad'), walls: [{ id: 'w1', a: 'x', b: 'y' }] } as never;
    const r = await savePlan('p3', bad);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.code).toBe('invalid');
    expect(await loadPlan('p3')).toBeNull();
  });

  it('keeps at most 20 versions, newest first, and deletes one', async () => {
    const plan = createBlankPlan('V');
    await savePlan('p4', plan);
    for (let i = 0; i < MAX_VERSIONS + 3; i++) await addVersion('p4', `v${i}`, plan);
    const list = await listVersions('p4');
    expect(list).toHaveLength(MAX_VERSIONS);
    expect(list[0]!.label).toBe(`v${MAX_VERSIONS + 2}`);
    expect(list.at(-1)!.label).toBe('v3');
    await deleteVersion('p4', list[0]!.id);
    expect(await listVersions('p4')).toHaveLength(MAX_VERSIONS - 1);
  });

  it('keeps an uploaded image per level, round trip, and drops it with the underlay or the plan', async () => {
    const scene = traced('Traced');
    const level = defaultLevel(scene).id;
    await savePlan('p5', scene);
    const r = await saveUnderlayImage(
      'p5',
      level,
      new Blob([PNG], { type: 'image/png' }),
      'plan.png',
    );
    expect(r.ok).toBe(true);
    const [img] = await listUnderlayImages('p5');
    expect(img).toMatchObject({ level_id: level, type: 'image/png', name: 'plan.png' });
    expect([...new Uint8Array(img!.bytes)]).toEqual([...PNG]);
    // Saving the plan with its underlay keeps the file.
    await savePlan('p5', scene);
    expect(await listUnderlayImages('p5')).toHaveLength(1);
    // Removing the underlay removes the file.
    await savePlan('p5', applyPlanCommand(scene, { type: 'set_underlay', underlay: null }));
    expect(await listUnderlayImages('p5')).toHaveLength(0);
    // Deleting the plan removes every file.
    await savePlan('p6', scene);
    await saveUnderlayImage('p6', level, new Blob([PNG], { type: 'image/png' }), 'plan.png');
    await deletePlan('p6');
    expect(await listUnderlayImages('p6')).toHaveLength(0);
  });

  it('never stores a mode on a project', async () => {
    await savePlan('p7', createBlankPlan('M'));
    const meta = (await listPlans()).find((p) => p.id === 'p7')!;
    expect(Object.keys(meta)).not.toContain('mode');
  });
});
