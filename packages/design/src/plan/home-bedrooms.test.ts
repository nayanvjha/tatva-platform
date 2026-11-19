import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { readRequirementsByGrammar } from './conversation/read-requirements';
import { defaultFloorProgramme } from './generate-v2';
import { generateHome } from './generate-home';
import { engineFindings, isHardFinding } from './hard-checks';
import { validatePlan } from './validate';
import { DEFAULT_BRIEF } from './language';

/**
 * BF-198 (D-BF-1981, BF-170-R2): a home's bedroom count is the home's, never each floor's. "3BHK
 * on a 30 by 40 plot, two floors" gave one design with five bedrooms (three below, two above).
 */

const BEDROOM = /bedroom$/;
const bedroomsOf = (scene: PlanScene) => scene.rooms.filter((r) => BEDROOM.test(r.type)).length;
const FT = 304.8;

describe("a home on more than one floor keeps the home's bedrooms", () => {
  it.each([
    ['g_plus', 2, 3, [1, 2]],
    ['g_plus', 2, 4, [2, 2]],
    ['g_plus', 2, 2, [1, 1]],
    ['g_plus', 2, 1, [0, 1]],
    ['g_plus', 3, 3, [1, 1, 1]],
    ['g_plus', 3, 4, [1, 1, 2]],
    ['duplex', 2, 3, [1, 2]],
  ] as const)('%s on %i floors with %i bedrooms splits %j', (kind, n, beds, split) => {
    const floors = defaultFloorProgramme(
      { ...DEFAULT_BRIEF, bedrooms: beds, bathrooms: 2, kitchen: 'closed', extras: ['pooja'] },
      kind,
      n,
    );
    expect(floors.map((f) => f.bedrooms)).toEqual(split);
    expect(floors.reduce((s, f) => s + f.bedrooms, 0)).toBe(beds);
    // The kitchen and the extras stay on the ground floor; a floor with a bedroom has a bathroom.
    expect(floors.map((f) => f.kitchen)).toEqual(['closed', ...floors.slice(1).map(() => 'none')]);
    expect(floors[0]!.extras).toEqual(['pooja']);
    for (const f of floors) if (f.bedrooms > 0) expect(f.bathrooms).toBeGreaterThan(0);
    expect(floors[0]!.bathrooms).toBeGreaterThan(0);
  });

  it('keeps the bathrooms asked for when there are at least as many as floors', () => {
    const floors = defaultFloorProgramme(
      { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 3 },
      'g_plus',
      2,
    );
    expect(floors.map((f) => f.bathrooms)).toEqual([1, 2]);
  });

  it('"3BHK on a 30 by 40 plot, two floors" gives three bedrooms in every option', () => {
    const read = readRequirementsByGrammar('3BHK on a 30 by 40 ft plot, two floors');
    const req = {
      ...read.requirements,
      vastu_mode: 'off' as const,
      plot: read.requirements.plot ?? {
        width_mm: Math.round(30 * FT),
        depth_mm: Math.round(40 * FT),
      },
    };
    expect(req.bedrooms).toBe(3);
    expect(req.floors?.count).toBe(2);
    const r = generateHome(req, null);
    if (!r.ok) throw new Error(`no options: ${JSON.stringify(r).slice(0, 300)}`);
    expect(r.options.length).toBeGreaterThan(0);
    for (const o of r.options) {
      expect(bedroomsOf(o.scene)).toBe(3);
      expect([...validatePlan(o.scene), ...engineFindings(o.scene)].filter(isHardFinding)).toEqual(
        [],
      );
    }
  });
});
