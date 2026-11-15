import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planFixtures } from '../benchmark';
import { DEFAULT_BRIEF } from '../language';
import { canonicalJson, generatePlansV2, hash32, mulberry32, seedFor } from './index';

const brief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  plot_width_mm: 11_000,
  plot_depth_mm: 14_000,
  extras: ['pooja', 'utility', 'store'] as ('pooja' | 'utility' | 'store')[],
  priorities: ['children', 'elders'] as ('children' | 'elders')[],
};

describe('generator v2 determinism and purity (DS-019 sub-task 2)', () => {
  it('the same input gives byte-identical output across 5 runs', () => {
    const outs = Array.from({ length: 5 }, () =>
      JSON.stringify(generatePlansV2({ brief, site: null })),
    );
    expect(new Set(outs).size).toBe(1);
  });

  it('shuffling extras, priorities and road order changes nothing', () => {
    const a = JSON.stringify(generatePlansV2({ brief, site: null }));
    const b = generatePlansV2({
      brief: {
        ...brief,
        extras: ['store', 'pooja', 'utility'],
        priorities: ['elders', 'children'],
      },
      site: null,
    });
    // The brief kept in each plan is the person's own; compare the layouts.
    const strip = (s: string) => s.replace(/"extras":\[[^\]]*\]|"priorities":\[[^\]]*\]/g, '');
    expect(strip(JSON.stringify(b))).toBe(strip(a));
    const corner = planFixtures().find((f) => f.id === 'c01-corner-2bhk')!;
    const r1 = JSON.stringify(generatePlansV2({ brief: corner.brief, site: corner.site }));
    const flipped = { ...corner.site!, road_edges: [...corner.site!.road_edges].reverse() };
    const r2 = generatePlansV2({ brief: corner.brief, site: flipped });
    expect(r2.ok).toBe(true);
    expect(seedFor({ brief: corner.brief, site: flipped })).toBe(
      seedFor({ brief: corner.brief, site: corner.site }),
    );
    if (r2.ok)
      expect(r2.variants.map((v) => v.scene.walls)).toEqual(
        (JSON.parse(r1) as { variants: { scene: { walls: unknown } }[] }).variants.map(
          (v) => v.scene.walls,
        ),
      );
  });

  it('canonical JSON sorts keys; the hash and generator are stable', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    expect(hash32('tatva')).toBe(hash32('tatva'));
    const r = mulberry32(7);
    const s = mulberry32(7);
    expect([r(), r(), r()]).toEqual([s(), s(), s()]);
  });

  it('no Math.random, no Date and no module-level mutable state in the engine', () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/Math\.random/);
      expect(src, f).not.toMatch(/\bDate\b/);
      expect(src, f).not.toMatch(/performance\.now/);
      expect(src, f).not.toMatch(/^(export )?let /m);
      expect(src, f).not.toMatch(/^(export )?var /m);
    }
  });

  it.each(['follow', 'practical'] as const)(
    'BF-192: Vastu %s gives byte-identical output, and the same seed as off',
    (mode) => {
      const b = {
        ...brief,
        facing: 'south' as const,
        vastu: true,
        ...(mode === 'practical' ? { vastu_mode: 'practical' as const } : {}),
      };
      const a1 = JSON.stringify(
        generatePlansV2({ brief: b, site: null }, undefined, { vastuEngine: 'v2' }),
      );
      const a2 = JSON.stringify(
        generatePlansV2({ brief: b, site: null }, undefined, { vastuEngine: 'v2' }),
      );
      expect(a1).toBe(a2);
      expect(seedFor({ brief: b, site: null })).toBe(
        seedFor({ brief: { ...brief, facing: 'south', vastu: false }, site: null }),
      );
    },
    120_000,
  );
});
