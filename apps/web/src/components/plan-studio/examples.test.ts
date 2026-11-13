import { validatePlan } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { EXAMPLE_BRIEFS, exampleProblem, makeExample } from './examples';

/** BF-012 (D-BF-0122): the three example homes are fixed, deterministic and clean. */
describe('example homes (BF-012)', () => {
  it('has the three fixed briefs: a 2BHK flat, a 3BHK house on 30 by 40 ft, a two-floor 4BHK on 40 by 60 ft', () => {
    expect(EXAMPLE_BRIEFS.map((e) => e.id)).toEqual([
      'flat-2bhk',
      'house-3bhk',
      'house-4bhk-two-floors',
    ]);
    const [flat, house, two] = EXAMPLE_BRIEFS.map((e) => e.brief);
    expect([flat!.home, flat!.bedrooms, flat!.floors]).toEqual(['apartment', 2, undefined]);
    expect([house!.home, house!.bedrooms, house!.plot_width_mm, house!.plot_depth_mm]).toEqual([
      'independent_house',
      3,
      9_150,
      12_200,
    ]);
    expect([two!.home, two!.floors?.length, two!.plot_width_mm, two!.plot_depth_mm]).toEqual([
      'independent_house',
      2,
      12_200,
      18_300,
    ]);
    expect(two!.floors!.reduce((s, f) => s + f.bedrooms, 0)).toBe(4);
  });

  it.each(EXAMPLE_BRIEFS.map((e) => [e.id, e] as const))(
    '%s: same brief, same plan twice, with zero error and zero PL-SITE findings',
    (_id, e) => {
      const a = makeExample(e);
      const b = makeExample(e);
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
      expect(a!.scene.rooms.map((r) => `${r.name}:${r.type}`)).toEqual(
        b!.scene.rooms.map((r) => `${r.name}:${r.type}`),
      );
      expect(JSON.stringify(a!.scene)).toBe(JSON.stringify(b!.scene));
      const findings = validatePlan(a!.scene);
      expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
      expect(findings.filter((f) => f.rule_id.startsWith('PL-SITE-'))).toEqual([]);
      expect(a!.scene.origin.kind).toBe('generated');
      expect(a!.rooms).toBeGreaterThan(0);
      expect(a!.builtUpMm2).toBeGreaterThan(0);
      expect(a!.scene.name).toBe(e.name);
    },
  );

  it('refuses an example with an error or a site finding', () => {
    const f = {
      basis: 'geometric' as const,
      message: 'm',
      element_ids: [] as string[],
      source: null,
    };
    expect(exampleProblem([{ ...f, rule_id: 'PL-X-01', severity: 'warning' }])).toBeNull();
    expect(exampleProblem([{ ...f, rule_id: 'PL-X-01', severity: 'error' }])).toBe('PL-X-01');
    expect(exampleProblem([{ ...f, rule_id: 'PL-SITE-03', severity: 'info' }])).toBe('PL-SITE-03');
  });
});
