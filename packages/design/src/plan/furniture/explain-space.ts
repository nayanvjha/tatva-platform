import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import { bounds } from '../../geometry';
import { DEFAULT_RULES, type RuleSet } from '../../rules';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { feetInches, metres, type SimpleUnits, simpleUnits } from '../display-units';
import { clearanceZones } from './clearance';
import { genericPiece } from './commands';
import { GENERIC_FURNITURE, genericFurniture, type GenericFurnitureItem } from './generic';

/**
 * BF-091 (requirement 10; D-BF-0915, REVIEW): why a piece does not fit, in plain words built only
 * from engine numbers: the piece's size (`GENERIC_FURNITURE`), the walking space it needs (the
 * largest clearance zone `clearanceZones` reads from `DEFAULT_RULES`), and the room's inner size
 * (the outer box of its floor inside the walls), in the person's units. When the piece itself is
 * smaller than the room, the room is too full rather than too small, and the text says so with
 * the same numbers. `inputs` lists every number the text may hold, for the traceability test.
 */

export interface SpaceExplanation {
  text: string;
  /** The engine values the text is built from, already in the person's units. */
  inputs: {
    piece: string;
    width: string;
    depth: string;
    clearance: string | null;
    room: string;
    room_width: string;
    room_depth: string;
    smaller: string | null;
  };
  /** True when the piece is bigger than the room; false when the room is too full. */
  too_small: boolean;
}

/** The plan's furniture copy (exact words from the prompt's section 8). */
export const FURNITURE_SPACE_COPY = {
  no_fit: '{A} {label} needs {w} x {d}{plus}. {Room} is {rw} x {rd}, so it does not fit. {try}',
  plus: ', plus {c} of walking space beside it',
  try_smaller: 'You could try {a} {smaller}, or make {room} bigger.',
  try_bigger: 'You could make {room} bigger.',
  crowded:
    '{A} {label} needs {w} x {d}{plus}. {Room} is {rw} x {rd}, but the pieces and door swings already there leave no wall long enough for it. You could move or remove a piece first.',
} as const;

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? `{${k}}`);

/** The largest walking or opening space the rule table asks for beside this piece (mm), or 0. */
export function pieceClearanceMm(
  item: GenericFurnitureItem,
  rules: RuleSet = DEFAULT_RULES,
): number {
  const probe: PlanFurniture = genericPiece(item, 'probe', 'probe', {
    x_mm: 0,
    y_mm: 0,
    rotation_deg: 0,
  });
  const zones = clearanceZones(probe, rules).filter((z) => z.need_mm > 0);
  // A drawer zone's need includes the piece's own depth; the walking space is the rule's value.
  return zones.reduce((m, z) => Math.max(m, z.rule.value_mm), 0);
}

/** The next smaller piece of the same category (by floor area), or null. */
export function smallerPiece(item: GenericFurnitureItem): GenericFurnitureItem | null {
  const area = (i: GenericFurnitureItem) => i.width_mm * i.depth_mm;
  const smaller = GENERIC_FURNITURE.filter(
    (i) => i.category === item.category && i.key !== item.key && area(i) < area(item),
  ).sort((a, b) => area(b) - area(a));
  return smaller[0] ?? null;
}

/** The room's floor inside its walls: the outer box width and depth (mm), or null. */
export function roomInnerSize(
  plan: PlanScene,
  roomId: string,
  an?: PlanAnalysis,
): { width: number; depth: number } | null {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const a = an ?? analysePlan(plan, room.level_id);
  const g = a.rooms.find((r) => r.room.id === roomId);
  const floor = g && (g.inner_polygon.length >= 3 ? g.inner_polygon : g.polygon);
  if (!floor || floor.length < 3) return null;
  const b = bounds(floor);
  return { width: Math.round(b.maxX - b.minX), depth: Math.round(b.maxY - b.minY) };
}

/** "A" or "An" before a label ("An L-shaped sofa"). */
export const articleFor = (label: string) => (/^[aeiou]/i.test(label) ? 'An' : 'A');

const lower1 = (s: string) => (/\d$/.test(s) ? s : s.toLowerCase());

/**
 * "A King-size bed needs 6 ft 1 in x 6 ft 9 in, plus 2 ft of walking space beside it. Bedroom 2 is
 * 9 ft x 10 ft, so it does not fit. You could try a Queen-size bed, or make Bedroom 2 bigger."
 * Null when the room or the piece is unknown, or the room is not closed by walls.
 */
export function notEnoughSpace(
  scene: PlanScene,
  roomId: string,
  key: string,
  units: SimpleUnits = simpleUnits(scene.display_units),
  an?: PlanAnalysis,
): SpaceExplanation | null {
  const item = genericFurniture(key);
  const room = scene.rooms.find((r) => r.id === roomId);
  if (!item || !room) return null;
  const size = roomInnerSize(scene, roomId, an);
  if (!size) return null;
  const len = (mm: number) => (units === 'metric' ? metres(mm) : feetInches(mm));
  const c = pieceClearanceMm(item);
  const smaller = smallerPiece(item);
  const inputs: SpaceExplanation['inputs'] = {
    piece: item.label,
    width: len(item.width_mm),
    depth: len(item.depth_mm),
    clearance: c > 0 ? len(c) : null,
    room: room.name,
    room_width: len(size.width),
    room_depth: len(size.depth),
    smaller: smaller?.label ?? null,
  };
  const fitsBySize =
    (item.width_mm <= size.width && item.depth_mm <= size.depth) ||
    (item.depth_mm <= size.width && item.width_mm <= size.depth);
  const plus = inputs.clearance ? fill(FURNITURE_SPACE_COPY.plus, { c: inputs.clearance }) : '';
  const values = {
    A: articleFor(item.label),
    label: item.label,
    w: inputs.width,
    d: inputs.depth,
    plus,
    Room: room.name,
    room: lower1(room.name) === room.name ? room.name : `the ${room.name.toLowerCase()}`,
    rw: inputs.room_width,
    rd: inputs.room_depth,
  };
  if (fitsBySize)
    return { text: fill(FURNITURE_SPACE_COPY.crowded, values), inputs, too_small: false };
  const tryText = smaller
    ? fill(FURNITURE_SPACE_COPY.try_smaller, {
        a: articleFor(smaller.label).toLowerCase(),
        smaller: smaller.label,
        room: values.room,
      })
    : fill(FURNITURE_SPACE_COPY.try_bigger, { room: values.room });
  return {
    text: fill(FURNITURE_SPACE_COPY.no_fit, { ...values, try: tryText }),
    inputs,
    too_small: true,
  };
}
