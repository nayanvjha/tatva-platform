import type { PlanFurniture } from '@tatva/contracts';
import { furnitureKind, GENERIC_BADGE, GENERIC_ESTIMATE_LABEL } from '@tatva/design';
import { len, type Units } from './format';

/**
 * BF-090 furniture copy (prompt section 8, sentence case). The badge and the estimate label come
 * from the engine so the screen and the data say the same words.
 */
export const FURNITURE_COPY = Object.freeze({
  action: 'Add furniture',
  title: (room: string) => `Add furniture to ${room}`,
  note: 'These are generic pieces at standard sizes. They are not real products.',
  badge: GENERIC_BADGE,
  estimate: GENERIC_ESTIMATE_LABEL,
  forRoom: 'For this room',
  other: 'Other pieces',
  close: 'Close',
  move: 'Move',
  turn: 'Turn',
  remove: 'Remove',
  lock: 'Lock this piece',
  locked: 'This piece is locked. Unlock it first.',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  moveUp: 'Move up',
  moveDown: 'Move down',
  /** MVP-T20: resize from the inspector. */
  resize: 'Resize',
  width: 'Width',
  depth: 'Depth',
  applySize: 'Apply size',
  sizeFixed: 'This piece keeps its listed or measured size.',
  sizeRange: (min: string, max: string) => `Width and depth go from ${min} to ${max}.`,
  noSpace: (room: string, label: string, size: string) =>
    `There is not enough free floor in ${room} for a ${label}. It needs ${size} plus walking space.`,
  added: (label: string) => `Added ${label}.`,
  heading: 'Furniture',
  size: 'Size',
  basis: 'Size from',
  rotation: 'Turned',
  /** BF-092: the size line of a verified product. */
  confirmed: 'Size confirmed by the maker',
});

/** "{width} x {depth}" in the person's units: "1,850 x 2,050 mm" or "6 ft 1 in x 6 ft 9 in". */
export function furnitureSize(width_mm: number, depth_mm: number, units: Units): string {
  if (units === 'metric')
    return `${Math.round(width_mm).toLocaleString('en-IN')} x ${len(depth_mm, 'metric')}`;
  return `${len(width_mm, 'imperial')} x ${len(depth_mm, 'imperial')}`;
}

const KIND_WORDS = { generic: ', generic', verified: ', verified product', own: ', your own item' };

/**
 * The accessible name of a piece: "{label}, generic, {w} by {d}, in {room}" (BF-092: the kind
 * in words for every piece, "verified product" or "your own item" for the other kinds).
 */
export function furnitureName(
  f: Pick<PlanFurniture, 'item' | 'size'>,
  room: string | null,
  units: Units,
): string {
  const w = len(f.size.width_mm, units);
  const d = len(f.size.depth_mm, units);
  const kind = KIND_WORDS[furnitureKind(f)];
  return `${f.item.label}${kind}, ${w} by ${d}, ${room ? `in ${room}` : 'not in a room'}`;
}
