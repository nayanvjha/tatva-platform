import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../commands';
import { createBlankPlan } from '../model';
import { untracedNumbers } from '../explain';
import { bedroomPlan } from '../__fixtures__/furniture-plans';
import { notEnoughSpace, pieceClearanceMm, roomInnerSize, smallerPiece } from './explain-space';
import { genericFurniture } from './generic';
import { DEFAULT_RULES } from '../../rules';

function smallRoom(units: 'imperial' | 'metric' = 'imperial') {
  const p = applyPlanCommands(createBlankPlan('Small'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 1_800,
      h_mm: 2_000,
      name: 'Bedroom 2',
      room_type: 'bedroom',
    },
  ]);
  return { ...p, display_units: units === 'metric' ? ('metric' as const) : ('imperial' as const) };
}

const inputText = (e: NonNullable<ReturnType<typeof notEnoughSpace>>) =>
  Object.values(e.inputs)
    .filter((v): v is string => typeof v === 'string')
    .join(' | ');

describe('BF-091 notEnoughSpace', () => {
  it('says why a king-size bed does not fit, with only engine numbers', () => {
    const p = smallRoom();
    const e = notEnoughSpace(p, p.rooms[0]!.id, 'bed_king')!;
    expect(e.too_small).toBe(true);
    expect(e.text).toMatch(
      /^A King-size bed needs 6 ft 1 in x 6 ft 9 in, plus 2 ft(?: \d+ in)? of walking space beside it\. Bedroom 2 is .+ x .+, so it does not fit\. You could try a Queen-size bed, or make Bedroom 2 bigger\.$/,
    );
    expect(untracedNumbers(e.text, inputText(e))).toEqual([]);
  });

  it('takes the clearance from DEFAULT_RULES and the size from the generic list', () => {
    const bed = genericFurniture('bed_king')!;
    expect(pieceClearanceMm(bed)).toBe(
      Math.max(DEFAULT_RULES.bed_side.value_mm, DEFAULT_RULES.bed_foot.value_mm),
    );
    expect(smallerPiece(bed)?.key).toBe('bed_queen');
    expect(smallerPiece(genericFurniture('bed_single')!)).toBeNull();
  });

  it('follows the person: metres for a metric plan', () => {
    const p = smallRoom('metric');
    const e = notEnoughSpace(p, p.rooms[0]!.id, 'bed_king')!;
    expect(e.text).toMatch(/needs 1\.9 m x 2\.\d m/);
    expect(e.text).not.toMatch(/\bft\b/);
    expect(untracedNumbers(e.text, inputText(e))).toEqual([]);
  });

  it('says the room is too full when the piece alone would fit', () => {
    const p = bedroomPlan();
    const e = notEnoughSpace(p, p.rooms[0]!.id, 'bed_double')!;
    expect(e.too_small).toBe(false);
    expect(e.text).toContain('leave no wall long enough');
    expect(untracedNumbers(e.text, inputText(e))).toEqual([]);
  });

  it('every piece in every room gives traceable numbers', () => {
    for (const plan of [smallRoom(), bedroomPlan(), smallRoom('metric')]) {
      const size = roomInnerSize(plan, plan.rooms[0]!.id)!;
      expect(size.width).toBeGreaterThan(0);
      for (const key of ['bed_king', 'sofa_l', 'dining_6', 'wardrobe_3door', 'pooja_unit']) {
        const e = notEnoughSpace(plan, plan.rooms[0]!.id, key)!;
        expect(untracedNumbers(e.text, inputText(e)), `${key}: ${e.text}`).toEqual([]);
      }
    }
  });

  it('is null for an unknown room or key', () => {
    const p = smallRoom();
    expect(notEnoughSpace(p, 'nope', 'bed_king')).toBeNull();
    expect(notEnoughSpace(p, p.rooms[0]!.id, 'throne')).toBeNull();
  });
});
