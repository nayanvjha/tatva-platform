import { describe, expect, it } from 'vitest';
import {
  feet,
  isCarPorchRoom,
  PARKING_BAY,
  PARKING_BAY_BASIS,
  PARKING_SIZE_NOTE,
  parkingCarsOf,
  parkingClearWidth,
  parkingSizeWords,
  porchCellSize,
  TWO_CAR_BASIS,
} from './parking';
import { ROOM_TABLE } from './rooms';
import { figureBasisProblem, isKnownSourceId, TATVA_ASSUMPTION } from './sources';

describe('BF-044 car porch size', () => {
  it('is the HBC 2017 garage minimum (RM-08), with the borrowing labelled an assumption', () => {
    expect(PARKING_BAY).toEqual({ width_mm: 2_750, depth_mm: 5_400 });
    expect(PARKING_BAY_BASIS[0]).toEqual({
      source_id: 'hbc-2017',
      clause: 'Table 7.4(1), garage (RM-08 in TATVA-DOCS/24 research/06)',
    });
    expect(PARKING_BAY_BASIS[1]!.source_id).toBe(TATVA_ASSUMPTION);
    for (const b of [...PARKING_BAY_BASIS, TWO_CAR_BASIS]) {
      expect(isKnownSourceId(b.source_id)).toBe(true);
      expect(figureBasisProblem(b)).toBeNull();
    }
    expect(PARKING_SIZE_NOTE).toMatch(
      /Haryana Building Code garage minimum; check with your architect/,
    );
    expect(PARKING_SIZE_NOTE).not.toMatch(/approved/i);
  });

  it('puts two cars side by side with no gap and sizes the cell on wall centre lines', () => {
    expect(parkingClearWidth(1)).toBe(2_750);
    expect(parkingClearWidth(2)).toBe(5_500);
    // Half an outer wall (115) and half an inner wall (57.5), rounded up to 50 mm.
    expect(porchCellSize(1, 230, 115)).toEqual({ w: 2_950, h: 5_600 });
    expect(porchCellSize(2, 230, 115)).toEqual({ w: 5_700, h: 5_600 });
  });

  it('is a room row: Car porch, other, public, not habitable, target equal to the minimum', () => {
    const r = ROOM_TABLE.parking;
    expect(r.name).toBe('Car porch');
    expect(r.type).toBe('other');
    expect(r.habitable).toBe(false);
    expect(r.min_area_mm2).toBe(2_750 * 5_400);
    expect(r.target_area_mm2).toBe(r.min_area_mm2);
    expect(r.min_width_mm).toBe(2_750);
  });

  it('reads the cars from the brief or its ground floor and says sizes in feet or metres', () => {
    expect(parkingCarsOf({ parking_cars: 2 })).toBe(2);
    expect(parkingCarsOf({})).toBe(0);
    expect(
      parkingCarsOf({
        floors: [{ bedrooms: 1, bathrooms: 1, kitchen: 'closed', extras: [], parking_cars: 1 }],
      }),
    ).toBe(1);
    expect(parkingSizeWords(1)).toBe('about 9 ft by 18 ft');
    expect(parkingSizeWords(2, 'm')).toBe('about 5.5 m by 5.4 m');
    expect(feet(2_750)).toBe(9);
    expect(isCarPorchRoom({ id: 'parking', name: 'x', type: 'other' })).toBe(true);
    expect(isCarPorchRoom({ id: 'r9', name: 'Car porch (2 cars)', type: 'other' })).toBe(true);
    expect(isCarPorchRoom({ id: 'r9', name: 'Store', type: 'other' })).toBe(false);
  });
});
