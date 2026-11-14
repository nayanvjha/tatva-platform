import { describe, expect, it } from 'vitest';
import { planFixtures } from '../benchmark/fixtures';
import { WORST_BRIEF, worstSite } from '../fixtures/worst-brief';
import { isHardSiteFinding } from '../hard-checks';
import { allowedFootprint, openSpaceOf } from '../site-limits';
import { validatePlan } from '../validate';
import { generatePlansV2, TOO_LONG } from './index';

describe('generator v2 input limits (DS-019 section 11)', () => {
  it('the worst-case brief on a 12-corner plot finishes with layouts or a plain refusal', () => {
    expect(worstSite().plot).toHaveLength(12);
    const res = generatePlansV2({ brief: WORST_BRIEF, site: worstSite() });
    expect(res.ok, res.ok ? '' : res.reason).toBe(true);
    if (res.ok) expect(res.variants.length).toBeGreaterThan(0);
  });

  it("stops when the caller's time check says so, with the time-out refusal", () => {
    const res = generatePlansV2(
      { brief: { ...WORST_BRIEF, plot_width_mm: 15_000, plot_depth_mm: 20_000 }, site: null },
      () => {},
      { overTime: () => true },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe(TOO_LONG);
      expect(res.suggestion).toBe('Use the simpler layout engine.');
    }
  });
});

describe('generator v2 within the plot limits (BF-042)', () => {
  // The BF-040 measured list: 21 of 52 layouts broke coverage on these seven plots.
  const measured = [
    's05-rect-noroad',
    's06-rect-4bhk',
    'l02-lshape-3bhk-vastu',
    'l04-lshape-3bhk',
    't02-trap-3bhk',
    't04-trap-4bhk',
    'c04-corner-4bhk',
  ];
  it.each(measured.map((id) => [id]))('%s returns layouts with no hard site finding', (id) => {
    const f = planFixtures().find((x) => x.id === id)!;
    const res = generatePlansV2({ brief: f.brief, site: f.site });
    expect(res.ok, res.ok ? '' : res.reason).toBe(true);
    if (!res.ok) return;
    expect(res.variants.length).toBeGreaterThan(0);
    for (const v of res.variants) {
      expect(validatePlan(v.scene).filter(isHardSiteFinding)).toEqual([]);
      const o = openSpaceOf(v.scene)!;
      expect(o.footprint_mm2).toBeLessThanOrEqual(allowedFootprint(f.site!).allowed_mm2 + 1);
    }
  });
});
