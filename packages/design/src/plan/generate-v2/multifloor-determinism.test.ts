import type { PlanBrief, PlanFloorBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { generatePlansMultiFloor } from './multifloor';

const base: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
  facing: 'east',
  bedrooms: 4,
  bathrooms: 4,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: true,
  budget: 'unknown',
};
const fl = (
  b: number,
  t: number,
  k: PlanFloorBrief['kitchen'],
  extras: PlanFloorBrief['extras'] = [],
): PlanFloorBrief => ({
  bedrooms: b,
  bathrooms: t,
  kitchen: k,
  extras,
});

describe('multi-floor determinism (DS-021 sub-task 6)', () => {
  it.each([
    ['G+1', { ...base, floors: [fl(2, 2, 'closed', ['pooja']), fl(2, 2, 'none', ['balcony'])] }],
    [
      'duplex',
      { ...base, kind: 'duplex' as const, floors: [fl(1, 1, 'open'), fl(2, 2, 'none', ['study'])] },
    ],
  ])('%s: byte-identical output across runs, and order of extras does not matter', (_n, brief) => {
    const a = JSON.stringify(generatePlansMultiFloor({ brief, site: null }));
    const b = JSON.stringify(generatePlansMultiFloor({ brief, site: null }));
    expect(a).toBe(b);
    const shuffled = {
      ...brief,
      floors: brief.floors.map((f) => ({ ...f, extras: [...f.extras].reverse() })),
    };
    const r1 = generatePlansMultiFloor({ brief, site: null });
    const r2 = generatePlansMultiFloor({ brief: shuffled, site: null });
    expect(r1.ok && r2.ok && r1.seed === r2.seed).toBe(true);
  });

  it.each(['follow', 'practical', 'off'] as const)(
    'BF-192: Vastu %s on the ground floor is deterministic, with ten components at most',
    (mode) => {
      const brief: PlanBrief = {
        ...base,
        vastu: mode !== 'off',
        ...(mode === 'practical' ? { vastu_mode: 'practical' as const } : {}),
        floors: [fl(2, 2, 'closed', ['pooja']), fl(2, 2, 'none', ['balcony'])],
      };
      const a = JSON.stringify(
        generatePlansMultiFloor({ brief, site: null }, undefined, { vastuEngine: 'v2' }),
      );
      const b = JSON.stringify(
        generatePlansMultiFloor({ brief, site: null }, undefined, { vastuEngine: 'v2' }),
      );
      expect(a).toBe(b);
      const r = JSON.parse(a) as {
        ok: boolean;
        variants?: {
          components: { key: string }[];
          vastu_summary?: string;
          vastu: { note: string } | null;
        }[];
      };
      if (!r.ok) return;
      for (const v of r.variants!) {
        expect(v.components.length).toBeLessThanOrEqual(10);
        expect(v.components.some((c) => c.key === 'vastu')).toBe(mode !== 'off');
        if (mode !== 'off') {
          expect(v.vastu_summary).toBeTruthy();
          expect(v.vastu?.note).toContain('Checked on the ground floor only.');
        }
      }
    },
    120_000,
  );

  it('reports real stages per variant and floor, in order', () => {
    const seen: string[] = [];
    generatePlansMultiFloor(
      { brief: { ...base, floors: [fl(2, 2, 'closed'), fl(2, 2, 'none')] }, site: null },
      (s, v, l) => seen.push(`${s}:${v ?? '-'}:${l ?? '-'}`),
    );
    expect(seen[0]).toBe('reading_brief:-:-');
    expect(seen).toContain('placing_stair:A:-');
    expect(seen).toContain('zoning:A:l1');
    expect(seen).toContain('zoning:A:l2');
    expect(seen).toContain('placing_doors_windows:A:l2');
    expect(seen).toContain('stacking:A:-');
    expect(seen).toContain('checking:A:-');
    expect(seen.indexOf('placing_stair:A:-')).toBeLessThan(seen.indexOf('zoning:A:l1'));
    expect(seen.indexOf('zoning:A:l2')).toBeLessThan(seen.indexOf('stacking:A:-'));
  });
});
