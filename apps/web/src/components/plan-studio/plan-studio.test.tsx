import { createBlankPlan, DEFAULT_BRIEF, generatePlans } from '@tatva/design';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanThumb } from './BriefWizard';
import { area, len, safeFileName } from './format';
import {
  addVersion,
  deletePlan,
  listPlans,
  listVersions,
  loadPlan,
  MAX_VERSIONS,
  savePlan,
} from './store';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

beforeEach(() => {
  (globalThis as unknown as { window: { localStorage: MemoryStorage } }).window = {
    localStorage: new MemoryStorage(),
  };
});

describe('plan store (on this device)', () => {
  it('saves, lists, loads and deletes a plan', () => {
    const plan = createBlankPlan('Flat 12B');
    expect(savePlan('p1', plan).ok).toBe(true);
    expect(listPlans().map((p) => p.name)).toEqual(['Flat 12B']);
    expect(loadPlan('p1')?.name).toBe('Flat 12B');
    deletePlan('p1');
    expect(listPlans()).toEqual([]);
    expect(loadPlan('p1')).toBeNull();
  });

  it('refuses a damaged or out-of-range plan instead of trusting it', () => {
    const bad = { ...createBlankPlan('Bad'), walls: [{ id: 'w1', a: 'x', b: 'y' }] } as never;
    expect(savePlan('p2', bad).ok).toBe(false);
    window.localStorage.setItem('tatva.plans.plan.v1.p3', '{"schema":"plan-1"');
    expect(loadPlan('p3')).toBeNull();
  });

  it('keeps at most 20 named versions', () => {
    const plan = createBlankPlan('V');
    for (let i = 0; i < MAX_VERSIONS + 3; i++) addVersion('p4', `v${i}`, plan);
    expect(listVersions('p4')).toHaveLength(MAX_VERSIONS);
  });
});

describe('formatting', () => {
  it('shows millimetres or feet and inches', () => {
    expect(len(3_600, 'metric')).toBe('3,600 mm');
    expect(len(3_600, 'imperial')).toBe('11 ft 10 in');
    expect(area(12_000_000, 'metric')).toBe('12 m²');
    expect(safeFileName('3BHK, 9 m by 12 m (A)')).toBe('3BHK-9-m-by-12-m-A');
  });
});

describe('plan thumbnail', () => {
  it('draws every room of a generated layout', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('no plan');
    const html = renderToStaticMarkup(
      <PlanThumb scene={res.variants[0]!.scene} label="Layout A" />,
    );
    expect(html).toContain('aria-label="Layout A"');
    expect((html.match(/<polygon/g) ?? []).length).toBe(res.variants[0]!.scene.rooms.length);
  });
});
