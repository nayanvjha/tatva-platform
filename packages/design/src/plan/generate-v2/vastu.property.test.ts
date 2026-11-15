import type { PlanBrief } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generateHome } from '../generate-home';
import { engineFindings, isHardFinding } from '../hard-checks';
import { DEFAULT_BRIEF } from '../language';
import { validatePlan } from '../validate';

/**
 * BF-192 property: for random briefs, orientations and modes, no option has a hard finding, and
 * follow never shows fewer options than off (D-BF-1925: a strategy whose Vastu-ranked layouts are
 * all removed is searched again as with Vastu off).
 */
describe('BF-192 Vastu in generation (property)', () => {
  it('no hard finding in any mode; follow shows at least as many options as off', () => {
    fc.assert(
      fc.property(
        fc.record({
          bedrooms: fc.integer({ min: 1, max: 3 }),
          facing: fc.constantFrom('north', 'east', 'south', 'west' as const),
          w: fc.integer({ min: 9, max: 13 }),
          d: fc.integer({ min: 12, max: 16 }),
          pooja: fc.boolean(),
          engine: fc.constantFrom('v1', 'v2' as const),
        }),
        (x) => {
          const base: PlanBrief = {
            ...DEFAULT_BRIEF,
            bedrooms: x.bedrooms,
            bathrooms: Math.min(2, x.bedrooms),
            plot_width_mm: x.w * 1_000,
            plot_depth_mm: x.d * 1_000,
            facing: x.facing,
            extras: x.pooja ? ['pooja'] : [],
            priorities: [],
          };
          const count: Record<string, number> = {};
          for (const mode of ['follow', 'practical', 'off'] as const) {
            const r = generateHome(
              {
                ...base,
                vastu: mode !== 'off',
                ...(mode === 'practical' ? { vastu_mode: 'practical' as const } : {}),
              },
              null,
              { vastuEngine: x.engine },
            );
            count[mode] = r.ok ? r.options.length : 0;
            if (!r.ok) continue;
            for (const o of r.options)
              expect(
                [...validatePlan(o.scene), ...engineFindings(o.scene)].filter(isHardFinding),
              ).toEqual([]);
          }
          expect(count.follow).toBeGreaterThanOrEqual(count.off!);
        },
      ),
      { numRuns: 8, seed: 192 },
    );
  }, 600_000);
});
