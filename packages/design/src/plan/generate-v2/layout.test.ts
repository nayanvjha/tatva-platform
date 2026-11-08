import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { planFixtures } from '../benchmark';
import { validatePlan } from '../validate';
import { generatePlansV2 } from './index';
import { slice } from './layout';

const fixture = (id: string) => planFixtures().find((f) => f.id === id)!;

function closedAndClean(scene: Parameters<typeof validatePlan>[0]) {
  const f = validatePlan(scene);
  expect(f.filter((x) => x.severity === 'error')).toEqual([]);
  expect(f.filter((x) => x.rule_id === 'PL-GEO-04')).toEqual([]);
  expect(analysePlan(scene).rooms.every((r) => r.face !== null)).toBe(true);
}

describe('generator v2 layout search (DS-019 sub-task 6)', () => {
  it('slices on a 50 mm step, each part at least its minimum', () => {
    expect(slice(10_000, [1, 1], [3_000, 3_000])).toEqual([5_000, 5_000]);
    const s = slice(9_970, [3, 1], [3_000, 3_000])!;
    expect(s.reduce((a, b) => a + b, 0)).toBe(9_970);
    expect(s.every((x) => x >= 3_000)).toBe(true);
    expect(slice(5_000, [1, 1], [3_000, 3_000])).toBeNull();
  });

  it('lays out L-shaped rooms (a bedroom round its bathroom, a room beside a trimmed corridor)', () => {
    const res = generatePlansV2({ brief: fixture('r08-3bhk-default').brief, site: null });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    let lShaped = 0;
    for (const v of res.variants) {
      closedAndClean(v.scene);
      lShaped += analysePlan(v.scene).rooms.filter(
        (r) => r.polygon && r.orthogonal && !r.rectangle && r.room.id !== 'passage',
      ).length;
    }
    expect(lShaped).toBeGreaterThan(0);
  });

  it('clips rooms to an angled envelope edge, with closed walls and no errors', () => {
    for (const id of ['t01-trap-2bhk', 't02-trap-3bhk', 't03-trap-narrowing']) {
      const f = fixture(id);
      const res = generatePlansV2({ brief: f.brief, site: f.site });
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      for (const v of res.variants) {
        closedAndClean(v.scene);
        const angled = analysePlan(v.scene).rooms.filter((r) => r.polygon && !r.orthogonal);
        expect(angled.length).toBeGreaterThan(0);
        // The walls stay inside the buildable area (no PL-SITE-01).
        expect(validatePlan(v.scene).some((x) => x.rule_id === 'PL-SITE-01')).toBe(false);
      }
    }
  });

  it('fills an L-shaped plot inside its envelope', () => {
    const f = fixture('l01-lshape-2bhk');
    const res = generatePlansV2({ brief: f.brief, site: f.site });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants) {
      closedAndClean(v.scene);
      expect(validatePlan(v.scene).some((x) => x.rule_id === 'PL-SITE-01')).toBe(false);
    }
  });

  it('a smaller search budget still returns valid layouts', () => {
    const res = generatePlansV2(
      { brief: fixture('r03-2bhk-default').brief, site: null },
      () => {},
      {
        budget: 40,
      },
    );
    expect(res.ok).toBe(true);
    if (res.ok) for (const v of res.variants) closedAndClean(v.scene);
  });
});
