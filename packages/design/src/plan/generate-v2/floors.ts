import {
  PLAN_DUPLEX_KITCHEN_MESSAGE,
  PLAN_FLOOR_LIMIT_MESSAGE,
  PLAN_MAX_FLOORS,
  type PlanBrief,
  type PlanFloorBrief,
  type PlanHomeLayout,
} from '@tatva/contracts';
import { attachOrder, ELDERS_BEDROOM_NAME, type RoomReq } from '../generate';
import { PARKING_ROOM_ID, PARKING_ROOM_NAME, type PlanRoomKey } from '../india';
import { programmeFromRooms, type Programme, type Zone } from './programme';

/**
 * Floors for multi-floor generation (DS-021 sub-tasks 1 to 3). Definitions (D-DS-175):
 * - G+1: two floors, each with its own programme; each may be its own home with its own kitchen;
 *   one stair serves both, inside the main walls or outside them (its own stair hall).
 * - Duplex: one home over two floors with one kitchen (normally on the ground floor) and an
 *   internal stair.
 * - G+2: three floors, the G+1 rules extended.
 * Tatva lays out up to three floors (D-DS-176).
 */

export const MAX_FLOORS = PLAN_MAX_FLOORS;
export const FLOOR_LIMIT_TEXT = PLAN_FLOOR_LIMIT_MESSAGE;
export const DUPLEX_KITCHEN_TEXT = PLAN_DUPLEX_KITCHEN_MESSAGE;
/** Level names and ids for generated floors (editable later in the editor). */
export const LEVEL_NAMES = ['Ground floor', 'First floor', 'Second floor'] as const;
export const LEVEL_IDS = ['l1', 'l2', 'l3'] as const;

/** True when the brief asks for two or three floors (the multi-floor path). */
export function isMultiFloorBrief(brief: PlanBrief): boolean {
  return (brief.floors?.length ?? 0) >= 2;
}

/** The brief's layout kind; absent: `single` for one floor, `g_plus` for more. */
export function homeLayoutOf(brief: PlanBrief): PlanHomeLayout {
  return brief.kind ?? ((brief.floors?.length ?? 1) >= 2 ? 'g_plus' : 'single');
}

/**
 * A brief with exactly one floor in `floors`, read as the PS-1 single-floor brief it means (so
 * single-floor generation is untouched). Any other brief is returned as it is.
 */
export function singleFloorBrief(brief: PlanBrief): PlanBrief {
  if (brief.floors?.length !== 1) return brief;
  const f = brief.floors[0]!;
  const { floors: _f, stair: _s, kind: _k, ...rest } = brief;
  return {
    ...rest,
    bedrooms: Math.max(1, f.bedrooms),
    bathrooms: Math.max(1, f.bathrooms),
    kitchen: f.kitchen === 'open' ? 'open' : 'closed',
    extras: [...f.extras],
  };
}

/** `total` over `n` floors, as even as it goes; the remainder on the upper floors, top first. */
function spread(total: number, n: number): number[] {
  const per = Math.floor(total / n);
  const rem = total % n;
  return Array.from({ length: n }, (_, i) => per + (i >= n - rem ? 1 : 0));
}

/**
 * BF-030 (D-BF-0305): the floors a layout kind starts with, from the single-floor brief's rooms.
 * Moved from the web wizard's `startFloors` (`FloorsStep.tsx`), which now re-exports it, so the
 * wizard and `briefFromRequirements` split floors the same way.
 *
 * BF-198 (D-BF-1981, BF-170-R2): the brief's bedrooms and bathrooms are the home's, not each
 * floor's (the contract's `PlanBrief` reading). They are split over the floors, as even as it
 * goes with the remainder upstairs (a 3BHK on two floors: one bedroom below, two above), so the
 * floors add up to the home's bedrooms exactly. Before, the ground floor kept them all and every
 * upper floor added two more ("3BHK, two floors" gave five bedrooms). A floor with a bedroom, and
 * the ground floor, keep at least one bathroom, so the bathrooms can be one more than asked when
 * there are fewer bathrooms than floors. The kitchen and the extra rooms stay on the ground floor.
 */
export function defaultFloorProgramme(
  brief: Pick<PlanBrief, 'bedrooms' | 'bathrooms' | 'kitchen' | 'extras'>,
  kind: PlanHomeLayout,
  count: number,
): PlanFloorBrief[] {
  const ground: PlanFloorBrief = {
    bedrooms: brief.bedrooms,
    bathrooms: brief.bathrooms,
    kitchen: brief.kitchen,
    extras: [...brief.extras],
  };
  if (kind === 'single') return [ground];
  const n = kind === 'duplex' ? 2 : Math.max(2, count);
  const beds = spread(brief.bedrooms, n);
  const baths = spread(brief.bathrooms, n).map((b, i) =>
    b === 0 && (i === 0 || beds[i]! > 0) ? 1 : b,
  );
  return beds.map((bedrooms, i) => ({
    bedrooms,
    bathrooms: baths[i]!,
    kitchen: i === 0 ? brief.kitchen : 'none',
    extras: i === 0 ? [...brief.extras] : [],
  }));
}

export interface FloorProgramme {
  index: number;
  level_id: string;
  name: string;
  label: string | null;
  /** The floor's brief after the elders move. */
  floor: PlanFloorBrief;
  /** Which home on the plot the floor belongs to (0 for the ground-floor home). */
  dwelling: number;
  hasKitchen: boolean;
  rooms: RoomReq[];
  programme: Programme;
  /** A brief for this floor alone, for the parts of the engine that read one (door widths for
   * elders, an open kitchen, room targets). */
  brief: PlanBrief;
}

export type FloorsResult =
  | { ok: true; floors: FloorProgramme[]; notes: string[] }
  | { ok: false; reason: string; suggestion: string };

const PUBLIC: PlanRoomKey[] = ['foyer', 'living', 'dining', 'balcony'];

/** Plain checks the contract also makes, so the engine refuses any input in plain words. */
export function checkFloorsBrief(
  brief: PlanBrief,
): { ok: true } | { ok: false; reason: string; suggestion: string } {
  const floors = brief.floors ?? [];
  if (floors.length > MAX_FLOORS)
    return { ok: false, reason: FLOOR_LIMIT_TEXT, suggestion: 'Choose up to three floors.' };
  if (floors.length < 2)
    return {
      ok: false,
      reason: 'A home on more than one floor needs two or three floors.',
      suggestion: 'Add a floor.',
    };
  const kind = homeLayoutOf(brief);
  const kitchens = floors.filter((f) => f.kitchen !== 'none').length;
  if (kind === 'duplex' && kitchens !== 1)
    return {
      ok: false,
      reason: DUPLEX_KITCHEN_TEXT,
      suggestion:
        'Keep the kitchen on one floor, or choose a G+1 house with a kitchen on each floor.',
    };
  if (kind === 'duplex' && floors.length !== 2)
    return {
      ok: false,
      reason: 'A duplex has exactly two floors.',
      suggestion: 'Choose a G+2 house for three floors.',
    };
  if (kind === 'g_plus' && floors[0]!.kitchen === 'none')
    return {
      ok: false,
      reason: 'The ground floor needs a kitchen.',
      suggestion: 'Add a kitchen to the ground floor.',
    };
  if (!floors.some((f) => f.bedrooms > 0))
    return {
      ok: false,
      reason: 'The home needs a bedroom.',
      suggestion: 'Add a bedroom to a floor.',
    };
  if (!floors.some((f) => f.bathrooms > 0))
    return {
      ok: false,
      reason: 'The home needs a bathroom.',
      suggestion: 'Add a bathroom to a floor.',
    };
  return { ok: true };
}

/**
 * "Elders at home" (D-DS-178, assumption from the PS-1 spec's stated preference, section 3.1): the
 * ground floor gets at least one bedroom and one bathroom, moved down from the lowest upper floor
 * of the same home when the ground floor has none. Returns the floors and a plain note, or a
 * refusal when nothing can move.
 */
function eldersMove(
  brief: PlanBrief,
  floors: PlanFloorBrief[],
  dwellingOf: number[],
): { floors: PlanFloorBrief[]; note: string | null } | { reason: string; suggestion: string } {
  if (!brief.priorities.includes('elders')) return { floors, note: null };
  const out = floors.map((f) => ({ ...f, extras: [...f.extras] }));
  const g = out[0]!;
  if (g.bedrooms > 0 && g.bathrooms > 0) return { floors: out, note: null };
  const same = (i: number) => i > 0 && dwellingOf[i] === dwellingOf[0];
  const moved: string[] = [];
  const sources = new Set<number>();
  if (g.bedrooms === 0) {
    const from = out.findIndex((f, i) => same(i) && f.bedrooms > 0);
    if (from < 0)
      return {
        reason: 'Elders at home needs a bedroom on the ground floor.',
        suggestion: 'Add a bedroom to the ground floor.',
      };
    out[from]!.bedrooms--;
    g.bedrooms++;
    moved.push('one bedroom');
    sources.add(from);
  }
  if (g.bathrooms === 0) {
    const from = out.findIndex((f, i) => same(i) && f.bathrooms > 0);
    if (from < 0)
      return {
        reason: 'Elders at home needs a bathroom on the ground floor.',
        suggestion: 'Add a bathroom to the ground floor.',
      };
    out[from]!.bathrooms--;
    g.bathrooms++;
    // BF-044 (D-BF-0442): a second bathroom moves down when the floor above keeps one, so the
    // elders' bedroom can have its own and the ground floor keeps a common one.
    if (out[from]!.bathrooms >= 2 && g.attached_baths === undefined) {
      out[from]!.bathrooms--;
      g.bathrooms++;
      moved.push('two bathrooms');
    } else moved.push('one bathroom');
    sources.add(from);
  }
  const names = [...sources].sort().map((i) => `the ${LEVEL_NAMES[i]!.toLowerCase()}`);
  return {
    floors: out,
    note: `Elders at home: ${moved.join(' and ')} moved from ${names.join(' and ')} to the ground floor.`,
  };
}

/** The rooms of one floor, in the fixed order `roomsForBrief` uses. Bedroom numbers run on
 * through the floors of one home; the first bedroom of each home is its master bedroom. */
function floorRooms(
  f: PlanFloorBrief,
  brief: PlanBrief,
  bedroomStart: number,
  ground = false,
  kidsAt = 2,
): RoomReq[] {
  const out: RoomReq[] = [];
  const kitchen = f.kitchen !== 'none';
  const living = kitchen || f.living === true;
  // BF-044: the car porch is on the ground floor only (the floor's own count, else the brief's).
  const cars = ground ? (f.parking_cars ?? brief.parking_cars ?? 0) : 0;
  if (cars > 0)
    out.push({
      key: 'parking',
      id: PARKING_ROOM_ID,
      name: cars === 2 ? `${PARKING_ROOM_NAME} (2 cars)` : PARKING_ROOM_NAME,
    });
  if (living && f.extras.includes('foyer')) out.push({ key: 'foyer', id: 'foyer', name: 'Foyer' });
  if (living)
    out.push({ key: 'living', id: 'living', name: kitchen ? 'Living room' : 'Family lounge' });
  if (kitchen) {
    out.push({ key: 'dining', id: 'dining', name: 'Dining' });
    out.push({
      key: 'kitchen',
      id: 'kitchen',
      name: f.kitchen === 'open' ? 'Kitchen (open)' : 'Kitchen',
    });
  }
  if (f.extras.includes('utility')) out.push({ key: 'utility', id: 'utility', name: 'Utility' });
  if (f.extras.includes('pooja')) out.push({ key: 'pooja', id: 'pooja', name: 'Pooja' });
  if (f.extras.includes('store')) out.push({ key: 'store', id: 'store', name: 'Store' });
  if (f.extras.includes('balcony')) out.push({ key: 'balcony', id: 'balcony', name: 'Balcony' });
  // BF-044: with elders at home, the ground floor's second bedroom (its only one, when it has
  // one) is the elders' bedroom.
  const eldersK =
    ground && brief.priorities.includes('elders') && f.bedrooms > 0
      ? f.bedrooms === 1
        ? 0
        : 1
      : null;
  const beds: string[] = [];
  for (let k = 0; k < f.bedrooms; k++) {
    const i = bedroomStart + k;
    const key: PlanRoomKey =
      i === 1
        ? 'master_bedroom'
        : brief.priorities.includes('children') && i === kidsAt && k !== eldersK
          ? 'kids_bedroom'
          : 'bedroom';
    out.push({
      key,
      id: `bed${i}`,
      ...(k === eldersK ? { elders: true as const } : {}),
      name:
        k === eldersK
          ? ELDERS_BEDROOM_NAME
          : i === 1
            ? 'Master bedroom'
            : key === 'kids_bedroom'
              ? "Children's bedroom"
              : `Bedroom ${i}`,
    });
    beds.push(`bed${i}`);
  }
  if (f.extras.includes('study')) out.push({ key: 'study', id: 'study', name: 'Study' });
  // Bathrooms as `roomsForBrief`: attached to this floor's bedrooms in order while more than one
  // remains; the rest are common (BF-044: or exactly the floor's `attached_baths`).
  let baths = f.bathrooms;
  let n = 1;
  const attachTo = attachOrder(
    beds,
    f.bathrooms,
    f.attached_baths,
    eldersK !== null ? beds[eldersK]! : null,
  );
  for (const bed of attachTo) {
    out.push({
      key: 'bath_attached',
      id: `bath${n}`,
      name: bed === 'bed1' ? 'Master bathroom' : `Bathroom ${n}`,
      attachedTo: bed,
    });
    baths--;
    n++;
  }
  const commons = baths;
  for (; baths > 0; baths--, n++)
    out.push({
      key: 'bath_common',
      id: `bath${n}`,
      name: commons === 1 ? (f.bedrooms ? 'Common bathroom' : 'Bathroom') : `Common bathroom ${n}`,
    });
  return out;
}

/**
 * Per-floor programmes (sub-task 3). Each floor becomes a room list with `roomsForBrief`-style
 * rules. A floor with a kitchen also has a living room and a dining area; a floor without one
 * holds bedrooms, bathrooms, study and balcony (and a family lounge only when asked for). So in a
 * duplex the shared rooms stay on the floor with the kitchen. An upper floor with no shared room
 * puts one room at the stair side (its study, else a bedroom) so the layout has a front band.
 */
export function floorProgrammes(brief: PlanBrief): FloorsResult {
  const chk = checkFloorsBrief(brief);
  if (!chk.ok) return chk;
  const kind = homeLayoutOf(brief);
  const input = brief.floors!;
  // Homes: in a G+1 or G+2 each floor with a kitchen starts a home; a floor without one belongs
  // to the home below. A duplex is one home.
  const dwellingOf: number[] = [];
  let d = -1;
  input.forEach((f, i) => {
    if (i === 0 || (kind !== 'duplex' && f.kitchen !== 'none')) d++;
    dwellingOf.push(d);
  });
  const moved = eldersMove(brief, input, dwellingOf);
  if ('reason' in moved) return { ok: false, ...moved };
  const notes = moved.note ? [moved.note] : [];
  const bedCount = new Map<number, number>();
  const floors = moved.floors.map((f, i): FloorProgramme => {
    const start = (bedCount.get(dwellingOf[i]!) ?? 0) + 1;
    bedCount.set(dwellingOf[i]!, start - 1 + f.bedrooms);
    // BF-044: with elders at home and two or more ground-floor bedrooms, the elders' bedroom is
    // the home's second, so the children's bedroom is the third.
    const kidsAt =
      dwellingOf[i] === 0 && brief.priorities.includes('elders') && moved.floors[0]!.bedrooms >= 2
        ? 3
        : 2;
    const rooms = floorRooms(f, brief, start, i === 0, kidsAt);
    const hasPublic = rooms.some((r) => PUBLIC.includes(r.key));
    const front =
      i > 0 && !hasPublic
        ? (rooms.find((r) => r.key === 'study') ??
          rooms.find((r) => r.key === 'bedroom' && !rooms.some((b) => b.attachedTo === r.id)) ??
          rooms.find((r) => r.key === 'bedroom' || r.key === 'kids_bedroom') ??
          rooms.find((r) => r.key === 'master_bedroom') ??
          null)
        : null;
    const fb: PlanBrief = {
      ...brief,
      bedrooms: Math.max(1, Math.min(4, f.bedrooms)),
      bathrooms: Math.max(1, Math.min(4, f.bathrooms)),
      kitchen: f.kitchen === 'open' ? 'open' : 'closed',
      extras: [...f.extras],
    };
    const zoneOf = (r: RoomReq): Zone | null => (front && r.id === front.id ? 'public' : null);
    return {
      index: i,
      level_id: LEVEL_IDS[i]!,
      name: LEVEL_NAMES[i]!,
      label: f.label ?? null,
      floor: f,
      dwelling: dwellingOf[i]!,
      hasKitchen: f.kitchen !== 'none',
      rooms,
      programme: programmeFromRooms(rooms, fb, zoneOf),
      brief: fb,
    };
  });
  return { ok: true, floors, notes };
}
