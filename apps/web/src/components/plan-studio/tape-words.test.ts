import { analysePlan, applyPlanCommand, createBlankPlan } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { TAPE_EXTRAS_HINT, tapeExtras, tapePrecision } from './tape-words';

/** G-22 gap: the tape measure extras in words. */
const box = () =>
  applyPlanCommand(createBlankPlan('Box'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4000,
    h_mm: 3000,
    name: 'Hall',
    room_type: 'living',
  });

describe('tape extras', () => {
  it('gives the clear distance between two parallel walls with the precision words', () => {
    const p = box();
    const an = analysePlan(p);
    const t = p.walls[0]!.thickness_mm;
    const r = tapeExtras(an, [
      { x: t / 2, y: 1500 },
      { x: 4000 - t / 2, y: 1500 },
    ]);
    expect(r.clear).toMatch(
      new RegExp(
        `^Clear between the walls, face to face: ${(4000 - t).toLocaleString('en-IN')} mm`,
      ),
    );
    expect(r.area).toBeNull();
    expect(r.precision).toBe(
      'Estimated: measured on the plan. Check on site before anything is made.',
    );
    expect(tapePrecision(an)).toBe(r.precision);
  });

  it('gives the area of a drawn shape in square metres and square feet', () => {
    const an = analysePlan(box());
    const r = tapeExtras(an, [
      { x: 500, y: 500 },
      { x: 2500, y: 500 },
      { x: 2500, y: 2500 },
      { x: 500, y: 2500 },
    ]);
    expect(r.area).toBe('Area of the shape: 4 m² (43 sq ft), closed back to the first point');
  });

  it('says nothing extra for two points off the walls', () => {
    const r = tapeExtras(analysePlan(box()), [
      { x: 1000, y: 1000 },
      { x: 2000, y: 2000 },
    ]);
    expect(r.clear).toBeNull();
    expect(TAPE_EXTRAS_HINT).toMatch(/parallel walls/);
  });
});
