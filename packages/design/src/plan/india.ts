import type { RoomType } from '@tatva/contracts';
import { ROOM_MINIMUMS } from '../rules';

/**
 * India room table for the plan generator (spec §10). Minimum areas and widths for habitable
 * rooms, kitchens and bathrooms are the verified Haryana Building Code 2017 values already in
 * `ROOM_MINIMUMS` (RM-01, RM-02, RM-04). Every TARGET size, and the minimums for rooms HBC does not
 * list (pooja, store, utility, balcony, foyer, passage), are Tatva ASSUMPTIONS used only to size
 * generated rooms; they never pass or fail anything on their own.
 */

export type PlanRoomKey =
  | 'living'
  | 'dining'
  | 'kitchen'
  | 'master_bedroom'
  | 'bedroom'
  | 'kids_bedroom'
  | 'bath_attached'
  | 'bath_common'
  | 'pooja'
  | 'study'
  | 'utility'
  | 'store'
  | 'balcony'
  | 'foyer'
  | 'passage';

export interface RoomSpec {
  key: PlanRoomKey;
  type: RoomType;
  name: string;
  target_area_mm2: number;
  min_area_mm2: number;
  min_width_mm: number;
  /** Where the minimum came from. */
  min_basis: 'regulation' | 'assumption';
  habitable: boolean;
}

const SRC = 'Tatva assumption (spec 03 §10), not a code value';

const hbc = (type: RoomType) => ROOM_MINIMUMS[type];

function spec(
  key: PlanRoomKey,
  type: RoomType,
  name: string,
  target_m2: number,
  fallbackMin: [number, number],
  habitable: boolean,
): RoomSpec {
  const rule = hbc(type);
  return {
    key,
    type,
    name,
    target_area_mm2: Math.round(target_m2 * 1_000_000),
    min_area_mm2: rule ? rule.min_area_mm2 : Math.round(fallbackMin[0] * 1_000_000),
    min_width_mm: rule ? rule.min_width_mm : fallbackMin[1],
    min_basis: rule ? 'regulation' : 'assumption',
    habitable,
  };
}

export const ROOM_TABLE: Record<PlanRoomKey, RoomSpec> = {
  living: spec('living', 'living', 'Living room', 17, [9.5, 2400], true),
  dining: spec('dining', 'dining', 'Dining', 10, [9.5, 2400], true),
  kitchen: spec('kitchen', 'kitchen', 'Kitchen', 7.5, [5.5, 1800], false),
  master_bedroom: spec('master_bedroom', 'master_bedroom', 'Master bedroom', 14, [9.5, 2400], true),
  bedroom: spec('bedroom', 'bedroom', 'Bedroom', 11.5, [9.5, 2400], true),
  kids_bedroom: spec('kids_bedroom', 'kids_bedroom', "Children's bedroom", 10.5, [9.5, 2400], true),
  bath_attached: spec('bath_attached', 'bathroom', 'Bathroom', 3.8, [1.8, 1200], false),
  bath_common: spec('bath_common', 'bathroom', 'Common bathroom', 3.4, [1.8, 1200], false),
  pooja: spec('pooja', 'pooja', 'Pooja', 2.4, [1.2, 1000], false),
  study: spec('study', 'study', 'Study', 9.5, [9.5, 2400], true),
  utility: spec('utility', 'utility', 'Utility', 3.2, [1.8, 1200], false),
  store: spec('store', 'other', 'Store', 2.6, [1.5, 1000], false),
  balcony: spec('balcony', 'balcony', 'Balcony', 4.5, [2.5, 1200], false),
  foyer: spec('foyer', 'foyer', 'Foyer', 4, [2.5, 1500], false),
  passage: spec('passage', 'other', 'Passage', 0, [0, 1000], false),
};

export const ROOM_TABLE_SOURCE = SRC;

/** Passage clear width (ASSUMPTION; 27/01 H5 path example 750 plus walls). */
export const PASSAGE_MM = 1_050;

/** Door clear widths (HBC via 24/01 and 27/01 line 423, verified): habitable 900 x 2100;
 * kitchen, bath and WC 750 x 2000. The main door width of 1,000 is a Tatva ASSUMPTION. */
export const DOOR_WIDTH = { habitable: 900, wet: 750, main: 1_000 } as const;
export const DOOR_HEIGHT = { habitable: 2_100, wet: 2_000 } as const;
export const DOOR_SOURCE =
  'Haryana Building Code 2017 via TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/01 (verified)';

/** Openable window area at least one eighth of the floor area (HBC, 27/01 line 424, verified). */
export const WINDOW_FLOOR_RATIO = 1 / 8;
export const WINDOW_SOURCE =
  'Haryana Building Code 2017, 1/8 of floor area, via TATVA-DOCS/27/01 (verified)';
export const WINDOW_DEFAULT = { height_mm: 1_200, sill_mm: 900, kitchen_sill_mm: 1_050 } as const;
export const VENTILATOR = { width_mm: 600, height_mm: 450, sill_mm: 1_800 } as const;

export function isWet(type: RoomType): boolean {
  return type === 'bathroom' || type === 'kitchen' || type === 'utility';
}

export function isHabitable(type: RoomType): boolean {
  return Boolean(hbc(type)) && type !== 'kitchen' && type !== 'bathroom';
}

/** Plan floor and wall styles for the 3D view (demo swatches, not products; D-AID-07 rule). */
export const PLAN_MATERIALS: readonly {
  id: string;
  label: string;
  surface: 'floor' | 'wall';
  hex: string;
}[] = [
  { id: 'tile-vitrified-ivory', label: 'Ivory vitrified tile', surface: 'floor', hex: '#E9E1D2' },
  { id: 'marble-white', label: 'White marble', surface: 'floor', hex: '#E7E3DC' },
  { id: 'oak-natural', label: 'Natural oak laminate', surface: 'floor', hex: '#C9A777' },
  { id: 'tile-terracotta', label: 'Terracotta tile', surface: 'floor', hex: '#B5643F' },
  { id: 'kota-stone', label: 'Kota stone', surface: 'floor', hex: '#8E9383' },
  { id: 'paint-ivory', label: 'Warm ivory paint', surface: 'wall', hex: '#F2ECDF' },
  { id: 'paint-olive', label: 'Restrained olive paint', surface: 'wall', hex: '#8C8A6A' },
  { id: 'gypsum-white', label: 'White plaster', surface: 'wall', hex: '#F6F4EF' },
  { id: 'paint-terracotta', label: 'Terracotta lime wash', surface: 'wall', hex: '#C98B6B' },
];

export function planMaterial(id: string) {
  return PLAN_MATERIALS.find((m) => m.id === id);
}

/** Vastu zones as preferences only (spec §7.1 PL-VASTU), read only when the person turned Vastu on
 * and set the facing. Never a code; the source is popular practice, labelled as such. */
export const VASTU_PREFERENCES: readonly {
  id: string;
  types: RoomType[];
  zone: 'ne' | 'se' | 'sw' | 'nw';
  text: string;
}[] = [
  {
    id: 'PL-VASTU-01',
    types: ['kitchen'],
    zone: 'se',
    text: 'Kitchen in the south-east part of the home',
  },
  {
    id: 'PL-VASTU-02',
    types: ['master_bedroom'],
    zone: 'sw',
    text: 'Master bedroom in the south-west part of the home',
  },
  {
    id: 'PL-VASTU-03',
    types: ['pooja'],
    zone: 'ne',
    text: 'Pooja room in the north-east part of the home',
  },
];
export const VASTU_SOURCE =
  'Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6)';

/** Fixed colours for the 3D view (lighting and glass), kept with the materials. */
export const SCENE_COLOURS = {
  glass: '#9EC3DA',
  ground: '#E6E1D6',
  sky: '#FFFFFF',
  skyGround: '#B8AE9C',
  sun: '#FFF4E0',
  wall: '#F2ECDF',
  floor: '#E9E1D2',
} as const;
