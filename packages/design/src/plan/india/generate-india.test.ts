import { HomeKind, type PlanBrief, type PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { ROOM_MINIMUMS } from '../../rules';
import { analysePlan } from '../analyse';
import { generatePlans, roomTargetArea } from '../generate';
import { generatePlansV2 } from '../generate-v2';
import { DEFAULT_BRIEF } from '../language';
import { validatePlan } from '../validate';
import { ROOM_TABLE } from './rooms';

const REG = new Set(Object.values(ROOM_MINIMUMS).map((r) => r!.id));

const brief = (home: HomeKind, vastu: boolean): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home,
  plot_width_mm: 11_000,
  plot_depth_mm: 15_000,
  bedrooms: 3,
  bathrooms: 2,
  extras: ['pooja'],
  facing: 'east',
  vastu,
});

/** Room minimum findings (regulation) of a generated plan, as stable strings. */
const minimumFindings = (p: PlanScene) =>
  validatePlan(p, analysePlan(p))
    .filter((f) => REG.has(f.rule_id))
    .map((f) => `${f.rule_id}:${f.message}`)
    .sort();

/** Rooms below their regulation minimum by area, measured inside the walls. */
const belowMinimum = (p: PlanScene) =>
  analysePlan(p)
    .rooms.filter((g) => {
      const r = ROOM_MINIMUMS[g.room.type];
      return r && g.net_area_mm2 < r.min_area_mm2;
    })
    .map((g) => g.room.name);

describe('DS-051 generator wiring: typologies and Vastu as a soft preference only', () => {
  for (const home of HomeKind.options) {
    it(`v1 (${home}): Vastu on adds no room below a regulation minimum, and stays deterministic`, () => {
      const on = generatePlans(brief(home, true));
      const off = generatePlans(brief(home, false));
      expect(on.ok && off.ok).toBe(true);
      if (!on.ok || !off.ok) return;
      on.variants.forEach((v, i) => {
        const o = off.variants[i]!;
        expect(minimumFindings(v.scene)).toEqual(minimumFindings(o.scene));
        for (const name of belowMinimum(v.scene)) expect(belowMinimum(o.scene)).toContain(name);
      });
      expect(JSON.stringify(generatePlans(brief(home, true)))).toBe(JSON.stringify(on));
    });

    it(`v2 (${home}): Vastu on never breaks a regulation minimum, and stays deterministic`, () => {
      const run = (vastu: boolean) =>
        generatePlansV2({ brief: brief(home, vastu), site: null }, () => {}, { budget: 60 });
      const on = run(true);
      expect(on.ok).toBe(true);
      if (!on.ok) return;
      for (const v of on.variants) {
        const below = belowMinimum(v.scene);
        // Any room below a minimum with Vastu on is also below it with the same layout's room
        // types when Vastu is off (Vastu only breaks ties between equal scores).
        if (below.length) {
          const off = run(false);
          const offBelow = off.ok ? off.variants.flatMap((x) => belowMinimum(x.scene)) : [];
          for (const name of below) expect(offBelow).toContain(name);
        }
      }
      expect(JSON.stringify(run(true))).toBe(JSON.stringify(on));
    });
  }

  it('reads villa targets from the typology and leaves the other homes on the table', () => {
    expect(roomTargetArea('living', brief('apartment', false))).toBe(
      ROOM_TABLE.living.target_area_mm2,
    );
    expect(roomTargetArea('living', brief('row_house', false))).toBe(
      ROOM_TABLE.living.target_area_mm2,
    );
    expect(roomTargetArea('living', brief('villa', false))).toBe(20_000_000);
    expect(roomTargetArea('kitchen', brief('villa', false))).toBe(
      ROOM_TABLE.kitchen.target_area_mm2,
    );
  });
});
