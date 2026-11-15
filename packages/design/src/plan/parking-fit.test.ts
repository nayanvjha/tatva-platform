import { describe, expect, it } from 'vitest';
import { regressionCases } from './benchmark/regression';
import { generateHome } from './generate-home';
import { parkingFit } from './parking-fit';

/** BF-044 item 12: `parkingFit` on a drawn plan (read only; BF-071's add_parking calls it). */
describe('BF-044 parkingFit', () => {
  const c = regressionCases().find((x) => x.id === 'large-40x60-north')!;
  const r = generateHome(c.brief, c.site, { strict: true });
  if (!r.ok) throw new Error('expected options');
  const plan = r.options[0]!.scene;

  it('says no, with numbers, when the open space at the road is under the bay depth', () => {
    const fit = parkingFit(plan, 1);
    expect(fit.fits).toBe(false);
    if (fit.fits) return;
    expect(fit.numbers.bay_depth_mm).toBe(5_400);
    expect(fit.numbers.free_depth_mm).toBeLessThan(5_400);
    expect(fit.numbers.free_depth_mm).toBeGreaterThan(0);
    expect(fit.reason).toMatch(/A car needs/);
    expect(fit.reason).not.toMatch(/approved/i);
  });

  it('says yes when the plot runs deeper in front of the house', () => {
    const roadEdge = plan.site!.entrance_edge!;
    const ys = plan.site!.plot.map((p) => p.y_mm);
    const top = Math.min(...ys);
    // Move the road edge 3 m out (a deeper front yard); the house is unchanged.
    const deeper = {
      ...plan,
      site: {
        ...plan.site!,
        plot: plan.site!.plot.map((p) => (p.y_mm === top ? { ...p, y_mm: p.y_mm - 3_000 } : p)),
      },
    };
    expect(roadEdge).toBe(0);
    const one = parkingFit(deeper, 1);
    expect(one.fits).toBe(true);
    if (one.fits) expect(one.along_mm[1] - one.along_mm[0]).toBe(2_750);
    const two = parkingFit(deeper, 2);
    expect(two.fits).toBe(true);
  });

  it('needs a plot with a road side', () => {
    expect(parkingFit({ ...plan, site: null }, 1).fits).toBe(false);
  });
});
