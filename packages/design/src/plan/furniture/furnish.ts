import type { PlanGenericFurnitureKey, PlanScene, RoomType } from '@tatva/contracts';
import { analysePlan } from '../analyse';
import { applyPlanCommands } from '../commands';
import { type SimpleUnits, simpleUnits } from '../display-units';
import { nextPlanId } from '../model';
import { furnitureFootprint, roomAt } from './clearance';
import { type FurnitureCommand, genericPiece, placeFurniture } from './commands';
import { notEnoughSpace } from './explain-space';
import { type CatalogueFurnitureEntry, catalogueItem, cataloguePiece } from './catalogue';
import { genericFurniture, type GenericFurnitureItem } from './generic';

/**
 * BF-091 (requirement 8; D-BF-0910, REVIEW): a basic set of generic pieces for a room. The room
 * designer's `adaptRoom` (`packages/design/src/adapt.ts`) was inspected first: it works on the
 * room designer's own scene and library and places only beds, wardrobes, side tables and desks,
 * so it cannot take generic plan pieces without changing its behaviour. A fixed set per room type
 * is used instead, each slot placed one by one with BF-090's `placeFurniture` on a copy (the
 * longest free wall first). A slot may list smaller alternatives, tried in order; a slot whose
 * category is already in the room is left out ("Already there"). Every slot that cannot be
 * placed is reported with its reason (`notEnoughSpace`); nothing is skipped silently. Pure and
 * deterministic: the same plan, room and style give the same commands and ids.
 */

export type FurnishStyle = 'minimal' | 'standard';

/** One slot: the first key that fits is placed. */
type Slot = readonly PlanGenericFurnitureKey[];

/**
 * IE-M1e (opt-in through `FurnishOptions.sanitary`): the bathroom set, shower first (it needs the
 * biggest clear wall), then the WC, then a vanity or, failing that, a wall basin. Keys come from
 * `SANITARY_FURNITURE`, not the closed tool key list.
 */
export const BATHROOM_SET: Record<FurnishStyle, readonly (readonly string[])[]> = {
  standard: [['shower'], ['wc'], ['vanity', 'basin']],
  minimal: [['wc'], ['basin']],
};

/** IE-M1d: the pieces that may stand away from the walls (tables people walk around). */
export const FREE_STANDING_CATEGORIES: ReadonlySet<string> = new Set([
  'dining_set',
  'coffee_table',
]);

const BEDROOM: Record<FurnishStyle, readonly Slot[]> = {
  standard: [['bed_double', 'bed_single'], ['wardrobe_2door', 'wardrobe_sliding'], ['side_table']],
  minimal: [
    ['bed_double', 'bed_single'],
    ['wardrobe_2door', 'wardrobe_sliding'],
  ],
};

/** The fixed sets (the prompt's requirement 8; master and children's bedrooms vary the bed). */
export const FURNISH_SETS: Partial<Record<RoomType, Record<FurnishStyle, readonly Slot[]>>> = {
  bedroom: BEDROOM,
  master_bedroom: {
    standard: [
      ['bed_king', 'bed_queen', 'bed_double'],
      ['wardrobe_3door', 'wardrobe_2door', 'wardrobe_sliding'],
      ['side_table'],
    ],
    minimal: [
      ['bed_queen', 'bed_double'],
      ['wardrobe_2door', 'wardrobe_sliding'],
    ],
  },
  kids_bedroom: {
    standard: [['bed_single'], ['wardrobe_2door', 'wardrobe_sliding'], ['study_table']],
    minimal: [['bed_single'], ['wardrobe_2door', 'wardrobe_sliding']],
  },
  living: {
    standard: [['sofa_3seat', 'sofa_2seat'], ['coffee_table'], ['tv_unit']],
    minimal: [['sofa_3seat', 'sofa_2seat'], ['tv_unit']],
  },
  dining: {
    standard: [['dining_6', 'dining_4']],
    minimal: [['dining_4']],
  },
  kitchen: {
    standard: [['kitchen_base_run'], ['fridge_space']],
    minimal: [['kitchen_base_run'], ['fridge_space']],
  },
  study: {
    standard: [['study_table'], ['study_chair'], ['bookshelf']],
    minimal: [['study_table'], ['study_chair']],
  },
  pooja: { standard: [['pooja_unit']], minimal: [['pooja_unit']] },
  foyer: { standard: [['shoe_rack'], ['console_table']], minimal: [['shoe_rack']] },
  utility: { standard: [['washing_machine_space']], minimal: [['washing_machine_space']] },
  balcony: { standard: [['bench']], minimal: [['bench']] },
};

export interface FurnishPlaced {
  id: string;
  /** The slot's generic piece (for a real product: the generic piece it stands in for). */
  item: GenericFurnitureItem;
  /** BF-092 / DS-036: the verified product placed instead, when real products were chosen. */
  catalogue?: CatalogueFurnitureEntry;
  x_mm: number;
  y_mm: number;
  rotation_deg: number;
}

export interface FurnishUnplaced {
  item: GenericFurnitureItem;
  reason: string;
}

export interface FurnishResult {
  room_id: string;
  commands: FurnitureCommand[];
  placed: FurnishPlaced[];
  unplaced: FurnishUnplaced[];
  /** Pieces left out because one of their category already stands in the room. */
  already: GenericFurnitureItem[];
  /** Set when the room type has no basic set (a bathroom), or the room is not closed. */
  no_set: string | null;
  /**
   * BF-092 / DS-036 (D-BF-0926): with real products chosen, the slots that got a generic piece
   * instead, and why ("No real product for this yet" or "No real product fits here").
   */
  generic_instead: FurnishUnplaced[];
}

export interface FurnishOptions {
  /**
   * BF-092 / DS-036: the catalogue variants to try first ("Use real products where you can").
   * Only verified variants are tried, in a fixed order (by catalogue id), so the same plan and
   * catalogue always give the same pieces. Absent: generic pieces only.
   */
  catalogue?: readonly CatalogueFurnitureEntry[];
  /** IE-M1c (opt-in, default off): prefer spots with no walking-space shortfall (see `PlaceOptions.preferClearance`). */
  preferClearance?: boolean;
  /**
   * IE-M1d (opt-in, default off, needs `preferClearance`): dining and coffee tables may stand away
   * from the walls when no wall spot leaves enough walking space (`PlaceOptions.freeStanding`).
   */
  freeStanding?: boolean;
  /** IE-M1e (opt-in, default off): bathrooms get `BATHROOM_SET` instead of "no basic set". */
  sanitary?: boolean;
}

/** Exact words for a slot that got a generic piece although real products were chosen. */
export const FURNISH_REAL_COPY = {
  none_yet: 'There is no real {piece} in the catalogue yet, so a generic piece is used.',
  none_fits: 'No real {piece} fits here, so a generic piece is used.',
} as const;

/** Plain words for a room type with no set. */
const NO_SET_MESSAGE = 'Tatva has no basic set of furniture for {room} yet.';

/** The categories of the pieces standing in a room now. */
function categoriesIn(plan: PlanScene, roomId: string): Set<string> {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return new Set();
  const an = analysePlan(plan, room.level_id);
  const out = new Set<string>();
  for (const f of plan.furniture) {
    if (f.level_id !== room.level_id) continue;
    if (roomAt(an, { x: f.x_mm, y: f.y_mm })?.room.id === roomId) out.add(f.category);
  }
  return out;
}

export function furnishRoom(
  scene: PlanScene,
  roomId: string,
  style: FurnishStyle,
  units: SimpleUnits = simpleUnits(scene.display_units),
  options: FurnishOptions = {},
): FurnishResult {
  const real = options.catalogue
    ? [...options.catalogue]
        .filter((e) => e.verified)
        .sort((a, b) =>
          a.catalogue_id < b.catalogue_id ? -1 : a.catalogue_id > b.catalogue_id ? 1 : 0,
        )
    : null;
  const room = scene.rooms.find((r) => r.id === roomId);
  const empty: FurnishResult = {
    room_id: roomId,
    commands: [],
    placed: [],
    unplaced: [],
    already: [],
    no_set: null,
    generic_instead: [],
  };
  if (!room) return { ...empty, no_set: 'Choose a room first.' };
  const set: readonly (readonly string[])[] | undefined =
    options.sanitary && room.type === 'bathroom'
      ? BATHROOM_SET[style]
      : FURNISH_SETS[room.type]?.[style];
  if (!set?.length) return { ...empty, no_set: NO_SET_MESSAGE.replace('{room}', room.name) };
  const have = categoriesIn(scene, roomId);
  let cur = scene;
  const out: FurnishResult = { ...empty };
  for (const slot of set) {
    const items = slot
      .map((k) => genericFurniture(k))
      .filter((i): i is GenericFurnitureItem => !!i);
    const first = items[0];
    if (!first) continue;
    if (have.has(first.category)) {
      out.already.push(first);
      continue;
    }
    let done = false;
    let lastReason: string | null = null;
    if (real) {
      const word = first.label.toLowerCase();
      const products = real.filter((e) => e.category === first.category);
      for (const e of products) {
        const at = placeFurniture(
          cur,
          catalogueItem(e),
          roomId,
          undefined,
          options.preferClearance
            ? {
                preferClearance: (spot) => cataloguePiece(e, '__candidate', room.level_id, spot),
                freeStanding: !!options.freeStanding && FREE_STANDING_CATEGORIES.has(e.category),
              }
            : {},
        );
        if (!at.ok) {
          if (at.reason === 'no_room') return { ...empty, no_set: at.message };
          continue;
        }
        const id = nextPlanId(cur, 'f');
        const cmd: FurnitureCommand = {
          type: 'add_furniture',
          catalogue: e,
          room_id: roomId,
          id,
          at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
        };
        cur = applyPlanCommands(cur, [cmd]);
        out.commands.push(cmd);
        out.placed.push({
          id,
          item: first,
          catalogue: e,
          x_mm: at.x_mm,
          y_mm: at.y_mm,
          rotation_deg: at.rotation_deg,
        });
        have.add(first.category);
        done = true;
        break;
      }
      if (done) continue;
      out.generic_instead.push({
        item: first,
        reason: (products.length
          ? FURNISH_REAL_COPY.none_fits
          : FURNISH_REAL_COPY.none_yet
        ).replace('{piece}', word),
      });
    }
    for (const item of items) {
      const at = placeFurniture(
        cur,
        item,
        roomId,
        undefined,
        options.preferClearance
          ? {
              preferClearance: (spot) => genericPiece(item, '__candidate', room.level_id, spot),
              freeStanding: !!options.freeStanding && FREE_STANDING_CATEGORIES.has(item.category),
            }
          : {},
      );
      if (!at.ok) {
        if (at.reason === 'no_room') {
          return { ...empty, no_set: at.message };
        }
        lastReason ??= notEnoughSpace(cur, roomId, item.key, units)?.text ?? at.message;
        continue;
      }
      const id = nextPlanId(cur, 'f');
      const cmd: FurnitureCommand = {
        type: 'add_furniture',
        key: item.key,
        room_id: roomId,
        id,
        at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
      };
      cur = applyPlanCommands(cur, [cmd]);
      out.commands.push(cmd);
      out.placed.push({ id, item, x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg });
      have.add(item.category);
      done = true;
      break;
    }
    if (!done)
      out.unplaced.push({ item: first, reason: lastReason ?? 'There is no free wall for it.' });
  }
  return out;
}

/** The footprint of a placed piece (tests). */
export function placedFootprint(p: FurnishPlaced) {
  const size = p.catalogue ?? p.item;
  return furnitureFootprint({
    x_mm: p.x_mm,
    y_mm: p.y_mm,
    rotation_deg: p.rotation_deg,
    size: { width_mm: size.width_mm, depth_mm: size.depth_mm },
  });
}
