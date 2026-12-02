import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from '../commands';
import { groundBox, twoFloorsWithStair } from '../fixtures/two-floor';
import { SECTION_TOO_SHORT } from '../section-lines';
import { stairGeometry } from '../stairs';
import { SECTION_EMPTY, sectionOf, sectionSvg } from './section';

/** Scenario 2 W2.06: sections cut from the model (AC-01, AC-02, AC-03, AC-06, AC-07). */
const across = (p: PlanScene, x = 1_500) =>
  applyPlanCommand(p, {
    type: 'add_section_line',
    level_id: 'l1',
    a: { x_mm: x, y_mm: -500 },
    b: { x_mm: x, y_mm: 6_500 },
    name: 'Section A',
    id: 'sec1',
  });
const drawn = (p: PlanScene, id = 'sec1') => {
  const d = sectionOf(p, id);
  if (!d || 'empty' in d) throw new Error('no drawing');
  return d;
};

describe('section lines', () => {
  it('AC-03: a line shorter than the minimum is refused and the scene is unchanged', () => {
    const p = groundBox();
    expect(() =>
      applyPlanCommand(p, {
        type: 'add_section_line',
        level_id: 'l1',
        a: { x_mm: 0, y_mm: 0 },
        b: { x_mm: 500, y_mm: 0 },
      }),
    ).toThrow(SECTION_TOO_SHORT);
    expect(p.section_lines).toBeUndefined();
  });

  it('AC-07: a plan saved before sections reads with none and keeps its shape after a line', () => {
    const p = groundBox();
    expect(PlanScene.parse(p).section_lines).toBeUndefined();
    const withLine = across(p);
    expect(PlanScene.safeParse(withLine).success).toBe(true);
    const removed = applyPlanCommand(withLine, { type: 'remove_section_line', id: 'sec1' });
    expect(removed.section_lines).toEqual([]);
  });

  it('AC-01: across the stair of a two-floor home, both levels and the stair risers show', () => {
    const p = across(twoFloorsWithStair());
    const d = drawn(p);
    expect(d.levels.map((l) => l.elevation_mm)).toEqual(
      [...p.levels]
        .sort((a, b) => a.elevation.value_mm - b.elevation.value_mm)
        .map((l) => l.elevation.value_mm),
    );
    expect(d.levels).toHaveLength(2);
    const stair = p.stairs[0]!;
    expect(d.stairs).toHaveLength(1);
    expect(d.stairs[0]!.risers).toBe(stair.risers);
    expect(d.stairs[0]!.riser_height_mm).toBe(
      Math.round(stairGeometry(stair, p.levels).riser_height_mm!),
    );
    // Walls cut on both floors: the top and bottom walls of the box.
    expect(new Set(d.cuts.map((c) => c.level_id))).toEqual(new Set(['l1', 'l2']));
    const svg = sectionSvg(d);
    expect(svg).toContain(`data-risers="${stair.risers}"`);
    expect(svg).toContain('Ground floor');
  });

  it('AC-02: a room with a 2700 mm ceiling is drawn at 2700; the level clear height is 3000', () => {
    const base = groundBox();
    const p = across({
      ...base,
      rooms: base.rooms.map((r) => ({ ...r, ceiling_height_mm: 2_700 })),
    });
    const d = drawn(p);
    expect(d.ceilings.map((c) => c.clear_mm)).toEqual([2_700]);
    expect(sectionSvg(d)).toContain('2,700 mm');
    const plain = drawn(across(base));
    expect(plain.ceilings.map((c) => c.clear_mm)).toEqual([plain.levels[0]!.clear_mm]);
  });

  it('a door the line passes through leaves a gap in the cut wall', () => {
    // The box's top wall (y = 0) has a 1000 mm door centred at 5000 mm from its start.
    const d = drawn(across(groundBox(), 5_000));
    expect(d.cuts.some((c) => c.gaps.length === 1 && c.gaps[0]!.z1 - c.gaps[0]!.z0 === 2_100)).toBe(
      true,
    );
  });

  it('AC-06: a line that crosses no wall answers the empty message, not an empty drawing', () => {
    const p = applyPlanCommand(groundBox(), {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: 20_000, y_mm: 0 },
      b: { x_mm: 20_000, y_mm: 5_000 },
      id: 'far',
    });
    expect(sectionOf(p, 'far')).toEqual({ empty: true, message: SECTION_EMPTY });
    expect(sectionOf(p, 'nope')).toBeNull();
  });
});
