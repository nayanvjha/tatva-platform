import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { builtUpArea, reraCarpetArea } from './areas';
import { applyPlanCommand } from './commands';
import { groundBox, twoFloors, twoFloorsWithStair } from './fixtures/two-floor';
import { stairGeometry } from './stairs';
import { validatePlan } from './validate';
import { voidAt, voidFindings } from './voids';

const base = twoFloorsWithStair();
const rules = (p: PlanScene) => validatePlan(p).map((f) => f.rule_id);
const square = (x: number, y: number, s: number) => [
  { x_mm: x, y_mm: y },
  { x_mm: x + s, y_mm: y },
  { x_mm: x + s, y_mm: y + s },
  { x_mm: x, y_mm: y + s },
];

describe('voids (DS-015)', () => {
  it('the linked opening follows the stair on move and rotate', () => {
    const moved = applyPlanCommand(base, {
      type: 'move_stair',
      id: 'stair1',
      x_mm: 3_000,
      y_mm: 5_500,
    });
    const v = moved.voids[0]!;
    expect(v.id).toBe(base.voids[0]!.id);
    expect(Math.min(...v.outline.map((p) => p.x_mm))).toBe(3_000);
    const turned = applyPlanCommand(moved, {
      type: 'rotate_stair',
      id: 'stair1',
      rotation_deg: 90,
    });
    const g = stairGeometry(turned.stairs[0]!, turned.levels);
    expect(turned.voids[0]!.outline).toEqual(
      g.footprint.map((p) => ({ x_mm: Math.round(p.x), y_mm: Math.round(p.y) })),
    );
    expect(rules(base)).not.toContain('PL-VOID-01');
  });

  it('PL-VOID-01: no opening above, or one smaller than the stair, is an error', () => {
    const none = { ...base, voids: [] };
    const f = validatePlan(none).find((x) => x.rule_id === 'PL-VOID-01')!;
    expect(f).toMatchObject({ severity: 'error', level_id: 'l2' });
    expect(f.message).toContain('no opening');
    const small = {
      ...base,
      voids: [
        {
          ...base.voids[0]!,
          outline: base.voids[0]!.outline.map((p) => ({ ...p, y_mm: Math.max(p.y_mm, 2_500) })),
        },
      ],
    };
    expect(validatePlan(small).find((x) => x.rule_id === 'PL-VOID-01')!.message).toContain(
      'smaller than the stair',
    );
  });

  it('PL-VOID-02: an opening crossing a room wall warns; one inside a room does not', () => {
    const p = applyPlanCommand(twoFloors(), {
      type: 'add_void',
      level_id: 'l2',
      outline: square(7_000, 2_000, 2_000),
    });
    expect(rules(p)).toContain('PL-VOID-02');
    const inside = applyPlanCommand(twoFloors(), {
      type: 'add_void',
      level_id: 'l2',
      outline: square(5_000, 2_000, 2_000),
    });
    expect(rules(inside)).not.toContain('PL-VOID-02');
    expect(voidAt(inside, 'l2', { x: 6_000, y: 3_000 })?.kind).toBe('double_height');
  });

  it('PL-VOID-03: an opening outside the outer walls warns', () => {
    const p = applyPlanCommand(twoFloors(), {
      type: 'add_void',
      level_id: 'l2',
      outline: square(10_000, 2_000, 1_000),
    });
    const f = voidFindings(p, 'l2');
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VOID-03']);
    expect(validatePlan(p).find((x) => x.rule_id === 'PL-VOID-03')!.level_id).toBe('l2');
  });

  it('room floor, carpet and built-up areas leave the opening out', () => {
    const before = twoFloors();
    const up0 = analysePlan(before, 'l2').rooms[0]!;
    const up1 = analysePlan(base, 'l2').rooms[0]!;
    expect(up1.void_area_mm2).toBeCloseTo(3_750_000, 0);
    expect(up0.net_area_mm2 - up1.net_area_mm2).toBeCloseTo(3_750_000, 0);
    const c0 = reraCarpetArea(before, undefined, 'l2').value_mm2!;
    const c1 = reraCarpetArea(base, undefined, 'l2').value_mm2!;
    expect(c0 - c1).toBeCloseTo(3_750_000, 0);
    const b0 = builtUpArea(before, undefined, 'l2').value_mm2!;
    const b1 = builtUpArea(base, undefined, 'l2').value_mm2!;
    expect(b0 - b1).toBeCloseTo(3_750_000, 0);
    // The ground floor is not changed by the opening above it.
    expect(analysePlan(base, 'l1').rooms[0]!.net_area_mm2).toBe(
      analysePlan(before, 'l1').rooms[0]!.net_area_mm2,
    );
  });

  it('commands refuse plainly; a stair opening cannot be edited on its own', () => {
    expect(() =>
      applyPlanCommand(groundBox(), {
        type: 'add_void',
        level_id: 'l1',
        outline: square(0, 0, 50),
      }),
    ).toThrow('An opening must be at least 100 mm by 100 mm.');
    expect(() => applyPlanCommand(base, { type: 'remove_void', id: base.voids[0]!.id })).toThrow(
      "A stair's opening goes when its stair is removed.",
    );
    expect(() =>
      applyPlanCommand(base, {
        type: 'update_void',
        id: base.voids[0]!.id,
        outline: square(0, 0, 1_000),
      }),
    ).toThrow(/follows its stair/);
    const p = applyPlanCommand(twoFloors(), {
      type: 'add_void',
      level_id: 'l2',
      outline: square(5_000, 2_000, 2_000),
    });
    const id = p.voids[0]!.id;
    const q = applyPlanCommand(p, {
      type: 'update_void',
      id,
      outline: square(5_000, 2_000, 1_000),
    });
    expect(q.voids[0]!.outline[1]!.x_mm).toBe(6_000);
    expect(applyPlanCommand(q, { type: 'remove_void', id }).voids).toEqual([]);
    expect(PlanScene.safeParse(q).success).toBe(true);
  });
});
