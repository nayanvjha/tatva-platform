import { describe, expect, it } from 'vitest';
import { WORST_BRIEF, worstSite } from '../fixtures/worst-brief';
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
