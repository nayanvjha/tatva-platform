import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { kitchenLayoutCandidates } from '../kitchen';
import { DEFAULT_BRIEF } from '../language';
import { validatePlan } from '../validate';
import { isWaterAndAirRule } from '../wet';
import { generatePlansV2 } from './index';
import { better, type Candidate, type Cell, kitchenFitOf } from './layout';
import { buildProgramme } from './programme';
import { SCORE_WEIGHTS } from './score';

/** DS-052 sub-task 9: the generator's wet-area and kitchen preferences. */

const brief = { ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 };
const p = buildProgramme(brief);
const kitchenId = p.rooms.find((r) => r.type === 'kitchen')!.id;
const cell = (room: string, w: number, h: number): Cell => ({
  room,
  rect: { x0: 0, y0: 0, x1: w, y1: h },
  poly: [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ],
});
const cand = (score: number, kitchenFit: number, index: number) =>
  ({ quick: { score }, vastu: null, kitchenFit, index }) as unknown as Candidate;

describe('DS-052 generator kitchen fit (tie-break only)', () => {
  it('reads a kitchen fit from the kitchen cell size', () => {
    // 1,585 by 1,885 mm inside: only a single wall fits.
    expect(kitchenFitOf(p, [cell(kitchenId, 1_700, 2_000)])).toBe(0);
    expect(kitchenFitOf(p, [cell(kitchenId, 2_500, 3_000)])).toBe(1);
    expect(kitchenFitOf(p, [])).toBe(0);
  });

  it('breaks ties only: a higher score always wins over a fitting kitchen', () => {
    expect(better(cand(80, 1, 2), cand(80, 0, 1))).toBeLessThan(0);
    expect(better(cand(81, 0, 2), cand(80, 1, 1))).toBeLessThan(0);
    expect(better(cand(80, 1, 1), cand(80, 1, 2))).toBeLessThan(0);
  });

  it('keeps wet clustering in the score (DS-019) and stays deterministic', () => {
    expect(SCORE_WEIGHTS.wet_clustering).toBeGreaterThan(0);
    const a = JSON.stringify(generatePlansV2({ brief, site: null }));
    const b = JSON.stringify(generatePlansV2({ brief, site: null }));
    expect(a).toBe(b);
  });

  it('gives every variant a kitchen with a layout better than a single wall, and no error', () => {
    const res = generatePlansV2({ brief, site: null });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants) {
      const an = analysePlan(v.scene);
      const k = v.scene.rooms.find((r) => r.type === 'kitchen')!;
      const fits = kitchenLayoutCandidates(v.scene, an, k.id)
        .candidates.filter((c) => c.fits)
        .map((c) => c.kind);
      expect(fits.some((x) => x !== 'single_wall')).toBe(true);
      const f = validatePlan(v.scene, an);
      expect(f.filter((x) => isWaterAndAirRule(x.rule_id) && x.severity === 'error')).toEqual([]);
      // No regulation minimum is traded: the tie-break acts only between layouts of equal score
      // (test above), and the 42-brief benchmark's outputs are unchanged by it (record DS-052).
      expect(f.some((x) => x.severity === 'error')).toBe(false);
    }
  });
});
