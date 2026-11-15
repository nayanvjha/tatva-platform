import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis } from './analyse';
import { wallFaces } from './faces';
import {
  BUILT_UP_DEFINITION,
  CARPET_EXCLUDED_ROOM_TYPES,
  isCarPorchRoom,
  RERA_CARPET_CITATION,
  WALL_TYPES,
} from './india';
import { levelView } from './model';
import { offsetRing, ringArea } from './offset';

/**
 * Plan areas with their definitions (DS-014 sub-tasks 12 to 14). Each function returns a number
 * with the definition and source it follows, or null with a plain reason, never a wrong number.
 *
 * - Carpet area follows the Real Estate (Regulation and Development) Act, 2016, section 2(k)
 *   (`RERA_CARPET_SOURCE`, D-DS-112). Section 2(k) is written for an apartment; for a plotted house
 *   the figure is "carpet area by the RERA 2(k) method", not a RERA registration figure.
 * - Built-up area has no statutory definition in the Act or in DS-017's national rows, so it is
 *   Tatva's own, labelled so (`BUILT_UP_DEFINITION`, D-DS-112).
 * - The footprint is the area inside the outer faces of the outer wall loops.
 */

export interface AreaResult {
  /** mm², or null when it cannot be computed (`reason` says why). */
  value_mm2: number | null;
  reason: string | null;
  /** False when a room's inside outline could not be built and PS-1's approximation was used. */
  exact: boolean;
  definition: string;
}

export const NEEDS_CLOSED_OUTER_WALL = 'Needs a closed outer wall';

export interface CarpetArea extends AreaResult {
  /** Floor inside the counted rooms (columns and free wall stubs in them included). */
  rooms_mm2: number;
  /** Area under internal walls with a counted room on both sides. */
  internal_walls_mm2: number;
  /** Rooms left out, by name (balconies). */
  excluded_rooms: string[];
}

export const RERA_CARPET_FORMULA =
  'Floor inside the walls of every room except balconies, plus the area under internal walls between those rooms; external walls, balconies and their walls are left out. Columns and free wall pieces inside a room count as internal partitions (Tatva reading). No service shafts, verandahs or open terraces are modelled.';

const isClosed = (an: PlanAnalysis) => an.outlines.length > 0;

/**
 * Carpet area by the RERA Act 2016 section 2(k) method (D-DS-112): the net usable floor area of
 * the rooms (balconies excluded, as the Act excludes exclusive balcony or verandah area) plus the
 * area under internal partition walls. A wall is internal when its type is not external
 * (`WALL_TYPES[kind].external`) and both its sides are counted rooms; a wall between a counted
 * room and a balcony or the outside is on the apartment's external face (Tatva reading).
 */
export function reraCarpetArea(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): CarpetArea {
  const an = analysis ?? analysePlan(scene, levelId);
  const definition = `As defined in ${RERA_CARPET_CITATION}`;
  if (!isClosed(an))
    return {
      value_mm2: null,
      reason: NEEDS_CLOSED_OUTER_WALL,
      exact: false,
      definition,
      rooms_mm2: 0,
      internal_walls_mm2: 0,
      excluded_rooms: [],
    };
  const counted = new Set<string>();
  const excluded: string[] = [];
  let rooms = 0;
  let exact = true;
  for (const r of an.rooms) {
    if (r.face === null) continue;
    // BF-044: the car porch is not inside the home, so it is not carpet area (D-BF-0441).
    if (CARPET_EXCLUDED_ROOM_TYPES.includes(r.room.type) || isCarPorchRoom(r.room)) {
      excluded.push(r.room.name);
      continue;
    }
    counted.add(r.room.id);
    rooms += r.net_area_mm2 + r.column_area_mm2 + r.stub_area_mm2;
    if (!r.area_exact) exact = false;
  }
  let walls = 0;
  const faces = wallFaces(scene, an, levelId);
  const live = new Set(an.edges);
  for (const f of faces.faces) {
    const e = an.pieces[f.piece]!;
    if (!live.has(e) || WALL_TYPES[f.kind].external) continue;
    const [l, r] = e.faces.map((i) => an.roomOfFace.get(i));
    if (l && r && counted.has(l) && counted.has(r)) walls += Math.abs(ringArea(f.polygon));
  }
  return {
    value_mm2: rooms + walls,
    reason: null,
    exact,
    definition,
    rooms_mm2: rooms,
    internal_walls_mm2: walls,
    excluded_rooms: excluded,
  };
}

/** Built-up area, Tatva's definition (D-DS-112): every closed room's floor (balconies included,
 * columns and stubs in them included) plus the area under every wall of the closed wall network. */
export function builtUpArea(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): AreaResult {
  const an = analysis ?? analysePlan(scene, levelId);
  if (!isClosed(an))
    return {
      value_mm2: null,
      reason: NEEDS_CLOSED_OUTER_WALL,
      exact: false,
      definition: BUILT_UP_DEFINITION,
    };
  let total = 0;
  let exact = true;
  for (const r of an.rooms) {
    if (r.face === null) continue;
    total += r.net_area_mm2 + r.column_area_mm2 + r.stub_area_mm2;
    if (!r.area_exact) exact = false;
  }
  const live = new Set(an.edges);
  for (const f of wallFaces(scene, an, levelId).faces) {
    if (live.has(an.pieces[f.piece]!)) total += Math.abs(ringArea(f.polygon));
  }
  return { value_mm2: total, reason: null, exact, definition: BUILT_UP_DEFINITION };
}

export const FOOTPRINT_DEFINITION =
  'The area inside the outer faces of the outer walls (each closed group of walls counted once).';

/** The plan footprint: each outer wall loop grown by half each wall's thickness. */
export function planFootprint(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): AreaResult & { polygons: Point[][] } {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  if (!isClosed(an))
    return {
      value_mm2: null,
      reason: NEEDS_CLOSED_OUTER_WALL,
      exact: false,
      definition: FOOTPRINT_DEFINITION,
      polygons: [],
    };
  const thickness = new Map(plan.walls.map((w) => [w.id, w.thickness_mm]));
  const polygons = an.outlines.map((o) =>
    offsetRing(
      o.polygon,
      o.ring_walls.map((w) => (thickness.get(w) ?? 0) / 2),
      ringArea(o.polygon) > 0 ? 'right' : 'left',
    ),
  );
  const total = polygons.reduce((s, p) => s + Math.abs(ringArea(p)), 0);
  return {
    value_mm2: total,
    reason: null,
    exact: true,
    definition: FOOTPRINT_DEFINITION,
    polygons,
  };
}
