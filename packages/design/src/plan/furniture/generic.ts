import type { FrontAccess, PlanFurnitureCategory, RoomType } from '@tatva/contracts';
import { type FigureBasis, sourceLine, TATVA_ASSUMPTION } from '../india/sources';

/**
 * BF-090 generic furniture (D-BF-0903; REVIEW). About 30 pieces at standard sizes that a person
 * can place on the plan's furniture layer before any real catalogue exists (SD-06, SD-28). None of
 * them is a real product: every piece shows "Generic, not a real product".
 *
 * Every size has a `basis` in the `FigureBasis` shape of `india/sources.ts`. A cited basis names a
 * row in `INDIA_SOURCES` that was read for this prompt (the NKBA Kitchen Planning Guidelines,
 * Guidelines 9a and 25, read again on 16 Nov 2026). Every other size is a Tatva estimate with a
 * plain reason, shown on screen as "Tatva standard size, estimate". No size was copied from a
 * retailer page or a summary. The room designer's demo templates (`../../library.ts`) are not
 * reused: they are demo values.
 *
 * Orientation follows `PlanFurniture`: at rotation 0 the front faces +y; `width_mm` runs along x
 * (along the wall the piece backs onto) and `depth_mm` along y.
 */

export interface GenericFurnitureItem {
  /** Lower-case and stable; stored as `item.ref`. */
  key: string;
  category: PlanFurnitureCategory;
  /** Plain words, for example "King-size bed". */
  label: string;
  /** Room types where the picker offers it first. */
  room_types: readonly RoomType[];
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  front_access: FrontAccess;
  basis: FigureBasis;
}

/** The words the screen shows for every size that has no read source. */
export const GENERIC_ESTIMATE_LABEL = 'Tatva standard size, estimate';
/** The badge on every generic piece. */
export const GENERIC_BADGE = 'Generic, not a real product';

const est = (reason: string): FigureBasis => ({
  source_id: TATVA_ASSUMPTION,
  reason: `${GENERIC_ESTIMATE_LABEL}: ${reason}`,
});

const BEDROOMS: readonly RoomType[] = ['bedroom', 'master_bedroom', 'kids_bedroom'];
const NKBA_DINER =
  'Guideline 9a: 610 mm wide for each seated diner at a 762 mm high table (width and height); the depth is a Tatva estimate';

export const GENERIC_FURNITURE: readonly GenericFurnitureItem[] = [
  // Beds: the front is the foot of the bed.
  {
    key: 'bed_single',
    category: 'bed',
    label: 'Single bed',
    room_types: BEDROOMS,
    width_mm: 900,
    depth_mm: 1_950,
    height_mm: 450,
    front_access: 'none',
    basis: est('a common single mattress of about 3 ft by 6.5 ft with a slim frame'),
  },
  {
    key: 'bed_double',
    category: 'bed',
    label: 'Double bed',
    room_types: BEDROOMS,
    width_mm: 1_350,
    depth_mm: 1_950,
    height_mm: 450,
    front_access: 'none',
    basis: est('a common double mattress of about 4.5 ft by 6.5 ft with a slim frame'),
  },
  {
    key: 'bed_queen',
    category: 'bed',
    label: 'Queen-size bed',
    room_types: BEDROOMS,
    width_mm: 1_550,
    depth_mm: 2_050,
    height_mm: 450,
    front_access: 'none',
    basis: est('a common queen mattress of about 5 ft by 6.5 ft plus a frame'),
  },
  {
    key: 'bed_king',
    category: 'bed',
    label: 'King-size bed',
    room_types: BEDROOMS,
    width_mm: 1_850,
    depth_mm: 2_050,
    height_mm: 450,
    front_access: 'none',
    basis: est('a common king mattress of about 6 ft by 6.5 ft plus a frame'),
  },
  {
    key: 'cot_baby',
    category: 'cot',
    label: 'Baby cot',
    room_types: BEDROOMS,
    width_mm: 700,
    depth_mm: 1_300,
    height_mm: 950,
    front_access: 'none',
    basis: est('a baby cot sized around a small cot mattress'),
  },
  // Wardrobes and storage.
  {
    key: 'wardrobe_2door',
    category: 'wardrobe',
    label: 'Two-door wardrobe',
    room_types: BEDROOMS,
    width_mm: 1_000,
    depth_mm: 600,
    height_mm: 2_100,
    front_access: 'hinged_doors',
    basis: est('two hinged doors of about 500 mm with a 600 mm deep carcass'),
  },
  {
    key: 'wardrobe_3door',
    category: 'wardrobe',
    label: 'Three-door wardrobe',
    room_types: BEDROOMS,
    width_mm: 1_500,
    depth_mm: 600,
    height_mm: 2_100,
    front_access: 'hinged_doors',
    basis: est('three hinged doors of about 500 mm with a 600 mm deep carcass'),
  },
  {
    key: 'wardrobe_sliding',
    category: 'wardrobe',
    label: 'Sliding wardrobe',
    room_types: BEDROOMS,
    width_mm: 1_800,
    depth_mm: 650,
    height_mm: 2_100,
    front_access: 'sliding_doors',
    basis: est('two sliding shutters with a deeper carcass for the track'),
  },
  {
    key: 'dresser',
    category: 'dresser',
    label: 'Dresser',
    room_types: BEDROOMS,
    width_mm: 900,
    depth_mm: 450,
    height_mm: 750,
    front_access: 'drawers',
    basis: est('a dressing table with drawers'),
  },
  {
    key: 'chest_of_drawers',
    category: 'dresser',
    label: 'Chest of drawers',
    room_types: BEDROOMS,
    width_mm: 800,
    depth_mm: 450,
    height_mm: 1_000,
    front_access: 'drawers',
    basis: est('a four-drawer chest'),
  },
  {
    key: 'side_table',
    category: 'side_table',
    label: 'Side table',
    room_types: [...BEDROOMS, 'living'],
    width_mm: 450,
    depth_mm: 400,
    height_mm: 550,
    front_access: 'none',
    basis: est('a bedside or sofa-side table'),
  },
  // Living room.
  {
    key: 'sofa_2seat',
    category: 'sofa',
    label: 'Two-seat sofa',
    room_types: ['living'],
    width_mm: 1_500,
    depth_mm: 850,
    height_mm: 800,
    front_access: 'seat',
    basis: est('two seats of about 600 mm plus arms'),
  },
  {
    key: 'sofa_3seat',
    category: 'sofa',
    label: 'Three-seat sofa',
    room_types: ['living'],
    width_mm: 2_100,
    depth_mm: 850,
    height_mm: 800,
    front_access: 'seat',
    basis: est('three seats of about 600 mm plus arms'),
  },
  {
    key: 'sofa_l',
    category: 'sofa',
    label: 'L-shaped sofa',
    room_types: ['living'],
    width_mm: 2_400,
    depth_mm: 1_600,
    height_mm: 800,
    front_access: 'seat',
    basis: est('the outer box of a corner sofa (Tatva places it as one rectangle)'),
  },
  {
    key: 'armchair',
    category: 'chair',
    label: 'Single seat',
    room_types: ['living'],
    width_mm: 800,
    depth_mm: 800,
    height_mm: 850,
    front_access: 'seat',
    basis: est('one upholstered seat with arms'),
  },
  {
    key: 'coffee_table',
    category: 'coffee_table',
    label: 'Coffee table',
    room_types: ['living'],
    width_mm: 1_000,
    depth_mm: 550,
    height_mm: 420,
    front_access: 'none',
    basis: est('a low table in front of a sofa'),
  },
  {
    key: 'tv_unit',
    category: 'tv_unit',
    label: 'TV unit',
    room_types: ['living', 'master_bedroom'],
    width_mm: 1_800,
    depth_mm: 400,
    height_mm: 500,
    front_access: 'none',
    basis: est('a low unit under a wall-mounted television'),
  },
  {
    key: 'bookshelf',
    category: 'bookshelf',
    label: 'Bookshelf',
    room_types: ['study', 'living'],
    width_mm: 900,
    depth_mm: 350,
    height_mm: 1_800,
    front_access: 'none',
    basis: est('open shelves deep enough for most books'),
  },
  {
    key: 'console_table',
    category: 'console_table',
    label: 'Console table',
    room_types: ['foyer', 'living'],
    width_mm: 1_000,
    depth_mm: 350,
    height_mm: 800,
    front_access: 'none',
    basis: est('a narrow table against a wall'),
  },
  // Dining: the width follows NKBA Guideline 9a, read for this prompt.
  {
    key: 'dining_4',
    category: 'dining_set',
    label: 'Four-seat dining set',
    room_types: ['dining', 'living', 'kitchen'],
    width_mm: 1_220,
    depth_mm: 900,
    height_mm: 762,
    front_access: 'seat',
    basis: { source_id: 'nkba-kpg', clause: `${NKBA_DINER} (two diners on each long side)` },
  },
  {
    key: 'dining_6',
    category: 'dining_set',
    label: 'Six-seat dining set',
    room_types: ['dining', 'living'],
    width_mm: 1_830,
    depth_mm: 900,
    height_mm: 762,
    front_access: 'seat',
    basis: { source_id: 'nkba-kpg', clause: `${NKBA_DINER} (three diners on each long side)` },
  },
  {
    key: 'crockery_unit',
    category: 'cabinet',
    label: 'Crockery unit',
    room_types: ['dining'],
    width_mm: 1_200,
    depth_mm: 450,
    height_mm: 1_800,
    front_access: 'hinged_doors',
    basis: est('a tall cabinet with hinged doors for dishes'),
  },
  {
    key: 'bench',
    category: 'bench',
    label: 'Bench',
    room_types: ['dining', 'foyer', 'balcony'],
    width_mm: 1_200,
    depth_mm: 400,
    height_mm: 450,
    front_access: 'seat',
    basis: est('a bench seating two'),
  },
  // Study.
  {
    key: 'study_table',
    category: 'desk',
    label: 'Study table',
    room_types: ['study', ...BEDROOMS],
    width_mm: 1_200,
    depth_mm: 600,
    height_mm: 750,
    front_access: 'seat',
    basis: est('a desk with room for a laptop and books'),
  },
  {
    key: 'study_chair',
    category: 'chair',
    label: 'Study chair',
    room_types: ['study', ...BEDROOMS],
    width_mm: 500,
    depth_mm: 500,
    height_mm: 900,
    front_access: 'seat',
    basis: est('a desk chair'),
  },
  // Kitchen and utility.
  {
    key: 'kitchen_base_run',
    category: 'kitchen_base',
    label: 'Kitchen base unit run',
    room_types: ['kitchen'],
    width_mm: 2_400,
    depth_mm: 610,
    height_mm: 850,
    front_access: 'hinged_doors',
    basis: {
      source_id: 'nkba-kpg',
      clause:
        'Guideline 25: countertop 610 mm deep (the depth); the run length and the height are Tatva estimates',
    },
  },
  {
    key: 'fridge_space',
    category: 'appliance',
    label: 'Refrigerator space',
    room_types: ['kitchen', 'dining'],
    width_mm: 700,
    depth_mm: 700,
    height_mm: 1_800,
    front_access: 'hinged_doors',
    basis: est('space for a common double-door refrigerator with a gap behind'),
  },
  {
    key: 'washing_machine_space',
    category: 'appliance',
    label: 'Washing machine space',
    room_types: ['utility', 'bathroom', 'balcony'],
    width_mm: 600,
    depth_mm: 600,
    height_mm: 850,
    front_access: 'hinged_doors',
    basis: est('space for a common front-loading washing machine'),
  },
  // Pooja and entrance.
  {
    key: 'pooja_unit',
    category: 'pooja_unit',
    label: 'Pooja unit',
    room_types: ['pooja', 'living', 'kitchen'],
    width_mm: 600,
    depth_mm: 450,
    height_mm: 1_500,
    front_access: 'hinged_doors',
    basis: est('a standing pooja unit with hinged doors'),
  },
  {
    key: 'shoe_rack',
    category: 'shoe_rack',
    label: 'Shoe rack',
    room_types: ['foyer', 'living'],
    width_mm: 900,
    depth_mm: 350,
    height_mm: 1_000,
    front_access: 'hinged_doors',
    basis: est('a shoe cabinet with hinged doors'),
  },
];

/**
 * IE-M1e: sanitary fixtures for a bathroom set. Kept apart from `GENERIC_FURNITURE` on purpose:
 * that list must match the closed key list Tatva AI's tools may name (`PlanGenericFurnitureKey`
 * in contracts), and the picker offers it. These are placed only by `furnishRoom` with
 * `sanitary: true`. No read source gives these sizes, so every one is a Tatva estimate.
 * No walking-space rule exists for them yet (`rules.ts`), so PL-FURN-04 does not check them.
 */
export const SANITARY_FURNITURE: readonly GenericFurnitureItem[] = [
  {
    key: 'shower',
    category: 'shower',
    label: 'Shower area',
    room_types: ['bathroom'],
    width_mm: 900,
    depth_mm: 900,
    height_mm: 50,
    front_access: 'none',
    basis: est('a square shower tray or wet area of about 3 ft'),
  },
  {
    key: 'wc',
    category: 'wc',
    label: 'WC',
    room_types: ['bathroom'],
    width_mm: 400,
    depth_mm: 700,
    height_mm: 400,
    front_access: 'none',
    basis: est('a floor-mounted western WC with its cistern, front facing into the room'),
  },
  {
    key: 'vanity',
    category: 'vanity',
    label: 'Vanity with basin',
    room_types: ['bathroom'],
    width_mm: 600,
    depth_mm: 480,
    height_mm: 850,
    front_access: 'hinged_doors',
    basis: est('a small floor-standing vanity cabinet with a basin on top'),
  },
  {
    key: 'basin',
    category: 'vanity',
    label: 'Wash basin',
    room_types: ['bathroom'],
    width_mm: 500,
    depth_mm: 400,
    height_mm: 850,
    front_access: 'none',
    basis: est('a wall-hung wash basin, for a bathroom too small for a vanity'),
  },
];

/** The piece with this key, or undefined (generic pieces first, then sanitary fixtures). */
export function genericFurniture(key: string): GenericFurnitureItem | undefined {
  return (
    GENERIC_FURNITURE.find((f) => f.key === key) ?? SANITARY_FURNITURE.find((f) => f.key === key)
  );
}

/** True when the size has no read source and must show `GENERIC_ESTIMATE_LABEL`. */
export function isEstimate(item: Pick<GenericFurnitureItem, 'basis'>): boolean {
  return item.basis.source_id === TATVA_ASSUMPTION;
}

/**
 * The size line under a piece: "Size from {source line}" for a read source, else
 * "Tatva standard size, estimate".
 */
export function genericSizeLine(item: Pick<GenericFurnitureItem, 'basis'>): string {
  return isEstimate(item) ? GENERIC_ESTIMATE_LABEL : `Size from ${sourceLine(item.basis)}`;
}

/**
 * The pieces for a room: those offered first for its type, then "Other pieces", each in list
 * order.
 */
export function genericFurnitureFor(roomType: RoomType): {
  first: GenericFurnitureItem[];
  other: GenericFurnitureItem[];
} {
  const first = GENERIC_FURNITURE.filter((f) => f.room_types.includes(roomType));
  const other = GENERIC_FURNITURE.filter((f) => !f.room_types.includes(roomType));
  return { first, other };
}
