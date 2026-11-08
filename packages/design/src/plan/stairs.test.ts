import { PlanScene, type PlanStair } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from './commands';
import { groundBox, twoFloors, twoFloorsWithStair } from './fixtures/two-floor';
import { planLength } from './model';
import { ringArea } from './offset';
import {
  STAIR_ASSUMPTION_LABEL,
  STAIR_RULES,
  stairFindings,
  stairGeometry,
  stairSolids,
  suggestRiserCount,
} from './stairs';
import { statusLadder, validatePlan } from './validate';

const valid = (p: unknown) => {
  const r = PlanScene.safeParse(p);
  return r.success ? 'ok' : r.error.issues.map((i) => i.message).join(' | ');
};

const base = twoFloorsWithStair();
const stair0 = base.stairs[0]!;

/** The plan with its stair patched (and the first floor at `rise`), for checks at their values. */
function withStair(patch: Partial<PlanStair>, rise = 3_000): PlanScene {
  return {
    ...base,
    levels: base.levels.map((l) =>
      l.id === 'l2' ? { ...l, elevation: { ...l.elevation, value_mm: rise } } : l,
    ),
    stairs: [{ ...stair0, ...patch }],
  };
}
const rules = (p: PlanScene) => stairFindings(p, []).map((f) => f.rule_id);

describe('stair geometry (DS-015)', () => {
  it('straight: one flight, riser height from the levels, footprint and symbols', () => {
    const g = stairGeometry(stair0, base.levels);
    expect(g.rise_mm).toBe(3_000);
    expect(stair0.risers).toBe(16);
    expect(g.riser_height_mm).toBe(187.5);
    expect(stair0.riser_mm).toBe(188);
    expect(stair0.run.value_mm).toBe(15 * 250);
    expect(g.flights).toHaveLength(1);
    expect(g.flights[0]!.riser_lines).toHaveLength(16);
    expect(g.footprint_area_mm2).toBe(1_000 * 3_750);
    const ys = g.footprint.map((p) => p.y);
    expect(Math.min(...ys)).toBe(1_750);
    expect(Math.max(...ys)).toBe(5_500);
    expect(g.foot).toEqual({ x: 1_500, y: 5_800 });
    expect(g.head).toEqual({ x: 1_500, y: 1_450 });
    expect(g.arrow.tip).toEqual({ x: 1_500, y: 1_750 });
    expect(g.landing_mm).toBeNull();
  });

  it('L: two flights round a landing, turning right or left', () => {
    const l: PlanStair = { ...stair0, kind: 'l_turn', risers: 16, landing_mm: null, turn: null };
    const g = stairGeometry(l, base.levels);
    expect(g.flights.map((f) => f.risers)).toEqual([8, 8]);
    expect(g.landings).toHaveLength(1);
    expect(g.landing_mm).toBe(1_000);
    // 7 treads, a 1 m landing, then 7 treads to the right.
    expect(g.footprint_area_mm2).toBe(1_000 * (1_750 + 1_000) + 1_000 * 1_750);
    expect(Math.max(...g.footprint.map((p) => p.x))).toBe(2_000 + 1_750);
    const left = stairGeometry({ ...l, turn: 'left' }, base.levels);
    expect(Math.min(...left.footprint.map((p) => p.x))).toBe(1_000 - 1_750);
    expect(left.footprint_area_mm2).toBe(g.footprint_area_mm2);
  });

  it('U (dog-leg and u_turn): two flights side by side round a landing', () => {
    const u: PlanStair = { ...stair0, kind: 'dog_leg', risers: 17 };
    const g = stairGeometry(u, base.levels);
    expect(g.flights.map((f) => f.risers)).toEqual([9, 8]);
    expect(g.flights.map((f) => f.treads)).toEqual([8, 7]);
    const xs = g.footprint.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(2_000);
    expect(g.footprint_area_mm2).toBe(1_000 * 3_000 + 1_000 * 2_750);
    expect(stairGeometry({ ...u, kind: 'u_turn' }, base.levels).footprint).toEqual(g.footprint);
  });

  it('turns in quarter turns, clockwise on screen from up the sheet', () => {
    const east = stairGeometry({ ...stair0, rotation_deg: 90 }, base.levels);
    expect(east.arrow.tip).toEqual({ x: 1_000 + 3_750, y: 6_000 });
    const g = stairGeometry({ ...stair0, rotation_deg: 180 }, base.levels);
    expect(Math.max(...g.footprint.map((p) => p.y))).toBe(5_500 + 3_750);
    expect(Math.abs(ringArea(g.footprint))).toBe(3_750_000);
  });

  it('suggestRiserCount gives the smallest count within the riser limit', () => {
    expect(suggestRiserCount(3_000)).toBe(16);
    expect(suggestRiserCount(3_040)).toBe(16);
    expect(suggestRiserCount(3_041)).toBe(17);
    expect(suggestRiserCount(2_850, 175)).toBe(17);
    expect(suggestRiserCount(0)).toBe(2);
  });

  it('solids climb one riser per tread, landings at their flight top', () => {
    const solids = stairSolids({ ...stair0, kind: 'dog_leg', risers: 16 }, base.levels);
    expect(solids.filter((s) => s.kind === 'landing')).toHaveLength(1);
    expect(solids.find((s) => s.kind === 'landing')!.z1).toBe(8 * 187.5);
    expect(Math.max(...solids.map((s) => s.z1))).toBe(15 * 187.5);
  });
});

describe('stair commands (DS-015)', () => {
  it('adds a stair with its linked opening on the floor above', () => {
    expect(valid(base)).toBe('ok');
    expect(base.voids).toHaveLength(1);
    expect(base.voids[0]).toMatchObject({ level_id: 'l2', kind: 'stair_well', stair_id: 'stair1' });
    expect(base.origin.edited).toBe(true);
  });

  it('refuses plainly', () => {
    const add = {
      type: 'add_stair' as const,
      from_level_id: 'l1',
      x_mm: 0,
      y_mm: 0,
      width_mm: 1_000,
      going_mm: 250,
    };
    expect(() => applyPlanCommand(groundBox(), add)).toThrow('Add a second floor first.');
    expect(() => applyPlanCommand(twoFloors(), { ...add, from_level_id: 'l2' })).toThrow(
      "The First floor's stair needs a floor above it.",
    );
    expect(() => applyPlanCommand(twoFloors(), { ...add, to_level_id: 'l1' })).toThrow(
      'A stair cannot connect a floor to itself.',
    );
    expect(() => applyPlanCommand(twoFloors(), { ...add, risers: 10 })).toThrow(
      /gives risers of 300 mm/,
    );
    expect(() => applyPlanCommand(twoFloors(), { ...add, kind: 'spiral' })).toThrow(
      'Spiral stairs are not drawn yet.',
    );
    expect(() => applyPlanCommand(twoFloors(), { ...add, width_mm: 400 })).toThrow(/Stair width/);
  });

  it('updates the riser count and the riser height follows', () => {
    const p = applyPlanCommand(base, { type: 'update_stair', id: 'stair1', patch: { risers: 15 } });
    expect(p.stairs[0]!.riser_mm).toBe(200);
    expect(validatePlan(p).some((f) => f.rule_id === 'PL-STAIR-01')).toBe(true);
    expect(valid(p)).toBe('ok');
  });

  it('a level height change re-sets the stair risers or refuses', () => {
    const p = applyPlanCommand(base, {
      type: 'set_level_elevation',
      id: 'l2',
      elevation_mm: 3_200,
    });
    expect(p.stairs[0]!.riser_mm).toBe(200);
    expect(() =>
      applyPlanCommand(base, { type: 'set_level_elevation', id: 'l2', elevation_mm: 5_000 }),
    ).toThrow(/gives risers of 313 mm/);
  });

  it('removes the stair and its opening', () => {
    const p = applyPlanCommand(base, { type: 'remove_stair', id: 'stair1' });
    expect(p.stairs).toEqual([]);
    expect(p.voids).toEqual([]);
  });

  it('the stairs layer lock refuses stair changes', () => {
    const locked = applyPlanCommand(base, { type: 'set_layer', layer: 'stairs', locked: true });
    expect(() =>
      applyPlanCommand(locked, { type: 'move_stair', id: 'stair1', x_mm: 0, y_mm: 0 }),
    ).toThrow('The stairs layer is locked.');
  });
});

describe('stair checks with sources (DS-015)', () => {
  it('PL-STAIR-01 riser at, under and over 190 mm', () => {
    expect(rules(withStair({ risers: 10 }, 1_900))).not.toContain('PL-STAIR-01');
    expect(rules(withStair({ risers: 10 }, 1_890))).not.toContain('PL-STAIR-01');
    expect(rules(withStair({ risers: 10 }, 1_910))).toContain('PL-STAIR-01');
  });

  it('PL-STAIR-02 going at, under and over 250 mm', () => {
    expect(rules(withStair({ tread_mm: 250 }))).not.toContain('PL-STAIR-02');
    expect(rules(withStair({ tread_mm: 251 }))).not.toContain('PL-STAIR-02');
    expect(rules(withStair({ tread_mm: 249 }))).toContain('PL-STAIR-02');
  });

  it('PL-STAIR-03 width at, under and over 1,000 mm', () => {
    expect(rules(withStair({ width: planLength(1_000, 'user') }))).not.toContain('PL-STAIR-03');
    expect(rules(withStair({ width: planLength(1_001, 'user') }))).not.toContain('PL-STAIR-03');
    expect(rules(withStair({ width: planLength(999, 'user') }))).toContain('PL-STAIR-03');
  });

  it('PL-STAIR-04 landing at, under and over the stair width (assumption)', () => {
    const l = (mm: number) =>
      withStair({ kind: 'l_turn', risers: 16, landing_mm: planLength(mm, 'user') });
    expect(rules(l(1_000))).not.toContain('PL-STAIR-04');
    expect(rules(l(1_001))).not.toContain('PL-STAIR-04');
    expect(rules(l(999))).toContain('PL-STAIR-04');
    expect(rules(withStair({}))).not.toContain('PL-STAIR-04');
  });

  it('PL-STAIR-05 risers in one flight at, under and over 12', () => {
    expect(rules(withStair({ risers: 12 }, 2_100))).not.toContain('PL-STAIR-05');
    expect(rules(withStair({ risers: 11 }, 2_000))).not.toContain('PL-STAIR-05');
    expect(rules(withStair({ risers: 13 }, 2_400))).toContain('PL-STAIR-05');
    // The same 16 risers split round a landing are 8 and 8.
    expect(rules(withStair({ kind: 'dog_leg', risers: 16 }))).not.toContain('PL-STAIR-05');
  });

  it('every check carries its verified source or the assumption label, and asks for review', () => {
    const p = withStair(
      {
        kind: 'l_turn',
        risers: 26,
        tread_mm: 240,
        width: planLength(900, 'user'),
        landing_mm: planLength(800, 'user'),
      },
      5_200,
    );
    const found = stairFindings(p, []).filter((f) => f.rule_id.startsWith('PL-STAIR-0'));
    expect(found.map((f) => f.rule_id).sort()).toEqual([
      'PL-STAIR-01',
      'PL-STAIR-02',
      'PL-STAIR-03',
      'PL-STAIR-04',
      'PL-STAIR-05',
    ]);
    for (const f of found) {
      expect(f.severity).toBe('warning');
      expect(f.message.endsWith('Flag for professional review.')).toBe(true);
      expect(f.level_id).toBe('l1');
      if (f.rule_id === 'PL-STAIR-04') {
        expect(f.basis).toBe('assumption');
        expect(f.source).toContain(STAIR_ASSUMPTION_LABEL);
      } else {
        expect(f.basis).toBe('regulation');
        expect(f.source).toContain('Model Building Bye-Laws 2016');
        expect(f.source).toContain('clause 4.17');
        expect(f.source).toContain('https://www.mohua.gov.in/');
        expect(f.source).toContain('read 8 November 2026');
      }
    }
    expect(Object.values(STAIR_RULES).every((r) => r.source.length > 40)).toBe(true);
  });

  it('PL-STAIR-06: the foot and head must be in a closed room', () => {
    expect(validatePlan(base).some((f) => f.rule_id === 'PL-STAIR-06')).toBe(false);
    const out = applyPlanCommand(base, {
      type: 'move_stair',
      id: 'stair1',
      x_mm: 9_000,
      y_mm: 5_500,
    });
    const f = validatePlan(out).find((x) => x.rule_id === 'PL-STAIR-06')!;
    expect(f).toMatchObject({ severity: 'error', level_id: 'l1' });
    expect(f.message).toContain('foot');
    expect(statusLadder(out, validatePlan(out), null)[3]!.reached).toBe(false);
  });
});

describe('reachability across levels (DS-015)', () => {
  it('an upper room reached only by the stair is reachable; without the stair it is not', () => {
    const geo4 = (p: PlanScene) => validatePlan(p).filter((f) => f.rule_id === 'PL-GEO-04');
    expect(geo4(base)).toEqual([]);
    const noStair = twoFloors();
    const f = geo4(noStair);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level_id: 'l2' });
    expect(f[0]!.message).toContain('through a door or a stair');
  });
});
