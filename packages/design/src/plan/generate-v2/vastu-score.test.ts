import { describe, expect, it } from 'vitest';
import { VASTU_PREFERENCES } from '../india';
import { DEFAULT_BRIEF } from '../language';
import { validatePlan } from '../validate';
import { generatePlansV2 } from './index';
import { VASTU_NOTE, vastuFromPoints, vastuScore } from './vastu-score';

const brief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  plot_width_mm: 11_000,
  plot_depth_mm: 14_000,
  extras: ['pooja' as const],
};

describe('generator v2 Vastu preference score (DS-019 sub-task 9)', () => {
  it('appears only with Vastu on and the facing known', () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const rooms = [{ name: 'Kitchen', type: 'kitchen' as const, at: { x: 9, y: 9 } }];
    expect(vastuFromPoints(false, 'north', box, rooms)).toBeNull();
    expect(vastuFromPoints(true, null, box, rooms)).toBeNull();
    const s = vastuFromPoints(true, 'north', box, rooms)!;
    // Top faces north: the bottom right is the south-east.
    expect(s).toMatchObject({ met: 1, of: 1 });
    expect(s.items[0]).toMatchObject({ id: 'PL-VASTU-01', met: true, room: 'Kitchen' });
    expect(s.note).toContain(VASTU_NOTE);
  });

  it('uses only the three existing preferences', () => {
    const res = generatePlansV2({ brief: { ...brief, vastu: true, facing: 'east' }, site: null });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants) {
      expect(v.vastu).not.toBeNull();
      expect(v.vastu!.of).toBe(3);
      expect(v.vastu!.items.map((i) => i.id)).toEqual(VASTU_PREFERENCES.map((x) => x.id));
      // It agrees with the PL-VASTU check: an unmet preference is an info finding.
      const unmet = validatePlan(v.scene).filter((f) => f.rule_id.startsWith('PL-VASTU'));
      expect(unmet.length).toBe(v.vastu!.of - v.vastu!.met);
      expect(vastuScore(v.scene)).toEqual(v.vastu);
    }
  });

  it('never changes validity or the main score components, only breaks ties', () => {
    const off = generatePlansV2({ brief: { ...brief, vastu: false, facing: 'east' }, site: null });
    const on = generatePlansV2({ brief: { ...brief, vastu: true, facing: 'east' }, site: null });
    expect(off.ok && on.ok).toBe(true);
    if (!off.ok || !on.ok) return;
    expect(on.variants.length).toBe(off.variants.length);
    for (const v of [...on.variants, ...off.variants])
      expect(validatePlan(v.scene).some((f) => f.severity === 'error')).toBe(false);
    for (const v of off.variants) expect(v.vastu).toBeNull();
    // The Vastu score is not one of the score's components.
    for (const v of on.variants) expect(v.components.map((c) => c.key)).not.toContain('vastu');
  });
});
