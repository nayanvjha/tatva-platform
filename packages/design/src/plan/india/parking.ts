import type { PlanBrief, PlanScene } from '@tatva/contracts';
import { type FigureBasis, TATVA_ASSUMPTION } from './sources';

/**
 * BF-044: the car porch (an open parking bay on the road side, under the house's own roof or
 * open). Out of scope: stilt parking, basements, garages with doors, driveways and turning space,
 * and the number of cars a city asks for (BF-121, SD-03).
 *
 * The only cited car-space size in the repository is the Haryana Building Code 2017 garage row
 * (RM-08 in TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06: 14.85 m², 2.75 m by 5.40 m, Table
 * 7.4(1), verified). MBBL 2016 was read on 14 Nov 2026 for a bay size: it gives parking counts
 * (Table 3.1, page 32: 2 ECS for plotted housing of 250 to 300 m²) and areas per car space with
 * their share of driveway (the Annexure form, page 190: 23 m² open, 28 m² covered, 32 m²
 * basement), but no bay width or depth, so the HBC garage minimum stays the size (D-BF-0440).
 */

/** One car bay, clear inside the walls (HBC 2017 Table 7.4(1), garage). */
export const PARKING_BAY = { width_mm: 2_750, depth_mm: 5_400 } as const;

/** Where the bay size comes from: the cited garage row, and the assumption that lets an open
 * porch borrow it. */
export const PARKING_BAY_BASIS: readonly FigureBasis[] = [
  {
    source_id: 'hbc-2017',
    clause: 'Table 7.4(1), garage (RM-08 in TATVA-DOCS/24 research/06)',
  },
  {
    source_id: TATVA_ASSUMPTION,
    reason:
      'HBC 2017 gives a minimum for a garage, not for an open car porch; Tatva uses the garage minimum for the porch because no Indian source in the repository sizes an open bay',
  },
];

/** Two cars stand side by side with no extra gap (a Tatva assumption, labelled). */
export const TWO_CAR_BASIS: FigureBasis = {
  source_id: TATVA_ASSUMPTION,
  reason:
    'two cars side by side take two bay widths with no extra gap between them; no source in the repository gives a gap',
};

/** The words shown with the porch size (UX: never "approved"). */
export const PARKING_SIZE_NOTE =
  'Sized from the Haryana Building Code garage minimum; check with your architect.';

/** The room id and name of the porch the generator draws. */
export const PARKING_ROOM_ID = 'parking';
export const PARKING_ROOM_NAME = 'Car porch';

/** Clear width of the porch for a number of cars (side by side). */
export function parkingClearWidth(cars: number): number {
  return Math.max(0, cars) * PARKING_BAY.width_mm;
}

/** The cars a brief asks to park (top level, else the ground floor's), 0 when absent. */
export function parkingCarsOf(brief: Pick<PlanBrief, 'parking_cars' | 'floors'>): number {
  return brief.parking_cars ?? brief.floors?.[0]?.parking_cars ?? 0;
}

const ceil50 = (v: number) => Math.ceil(v / 50) * 50;

/**
 * The porch cell on wall centre lines (D-BF-0441): the clear bay plus half an outer wall on the
 * road side and the plot side, and half an inner wall on the side shared with the home, rounded up
 * to the 50 mm grid, so the clear size inside the walls is never under the bay.
 */
export function porchCellSize(
  cars: number,
  exteriorMm: number,
  interiorMm: number,
): { w: number; h: number } {
  return {
    w: ceil50(parkingClearWidth(cars) + exteriorMm / 2 + interiorMm / 2),
    h: ceil50(PARKING_BAY.depth_mm + exteriorMm / 2 + interiorMm / 2),
  };
}

/** True for the car porch room of a plan (by id, or by type and name for an edited plan). */
export function isCarPorchRoom(r: Pick<PlanScene['rooms'][number], 'id' | 'name' | 'type'>) {
  return (
    r.id === PARKING_ROOM_ID ||
    (r.type === 'other' && r.name.trim().toLowerCase().startsWith('car porch'))
  );
}

/** Feet and inches to the nearest foot, as the UX copy says sizes ("about 9 ft by 18 ft"). */
export const feet = (mm: number) => Math.round(mm / 304.8);

/** "about 9 ft by 18 ft" (one car) in the person's feet, or metres. */
export function parkingSizeWords(cars: number, units: 'ft' | 'm' = 'ft'): string {
  const w = parkingClearWidth(Math.max(1, cars));
  const d = PARKING_BAY.depth_mm;
  if (units === 'ft') return `about ${feet(w)} ft by ${feet(d)} ft`;
  const m = (mm: number) => (mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return `about ${m(w)} m by ${m(d)} m`;
}
