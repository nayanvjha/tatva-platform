import { PASSAGE_MM } from '../india';
import type { Rect } from './geom';

/**
 * Corridors for generator v2 (DS-019 sub-task 7). A corridor is an explicit passage room at least
 * `PASSAGE_MM` wide (Tatva assumption, 1,050 mm) made of one or more rectangles (a straight run, or
 * an L or T with its connector). It is trimmed to the rooms it serves: the strip beyond the last
 * door each way goes to the end room instead, which then becomes L-shaped. Dead ends longer than
 * 3 m (proposal, assumption) are scored down, never forbidden.
 */

export const CORRIDOR_MM = PASSAGE_MM;
/** Shared wall a room keeps along a corridor: a door of up to 1,000 mm (900 mm, or 1,000 mm with
 * elders at home) with 100 mm of wall each side and 100 mm to spare. */
export const DOOR_ALONG_MM = 1_300;

const up50 = (v: number) => Math.ceil(v / 50) * 50;
const down50 = (v: number) => Math.floor(v / 50) * 50;

/**
 * The run of a corridor strip `[lo, hi]` that still touches every served interval by
 * `DOOR_ALONG_MM` and covers each `keep` interval in full. Returns null when nothing is trimmed.
 */
export function trimRun(
  lo: number,
  hi: number,
  served: readonly [number, number][],
  keep: readonly [number, number][],
): [number, number] | null {
  if (!served.length) return null;
  let a = hi;
  let b = lo;
  for (const [s0, s1] of served) {
    a = Math.min(a, s1 - DOOR_ALONG_MM);
    b = Math.max(b, s0 + DOOR_ALONG_MM);
  }
  for (const [k0, k1] of keep) {
    a = Math.min(a, k0);
    b = Math.max(b, k1);
  }
  a = Math.max(lo, down50(a));
  b = Math.min(hi, up50(b));
  if (b - a < CORRIDOR_MM) return null;
  if (a <= lo && b >= hi) return null;
  return [a, b];
}

/**
 * Dead-end lengths of corridor rectangles: for each rectangle, along its long side, the distance
 * from each end that does not join another corridor rectangle to the nearest door (taken as the
 * centre of the connection less half a door).
 */
export function deadEnds(
  cells: readonly Rect[],
  connections: readonly { cell: number; lo: number; hi: number }[],
): number[] {
  const out: number[] = [];
  cells.forEach((c, i) => {
    const alongX = c.x1 - c.x0 >= c.y1 - c.y0;
    const start = alongX ? c.x0 : c.y0;
    const end = alongX ? c.x1 : c.y1;
    if (end - start < 2 * CORRIDOR_MM) return;
    const mine = connections.filter((k) => k.cell === i);
    if (!mine.length) return;
    const joinsAt = (v: number) =>
      cells.some(
        (o, j) =>
          j !== i &&
          (alongX
            ? (o.x1 === v || o.x0 === v) && o.y0 < c.y1 && o.y1 > c.y0
            : (o.y1 === v || o.y0 === v) && o.x0 < c.x1 && o.x1 > c.x0),
      );
    const near = Math.min(...mine.map((k) => (k.lo + k.hi) / 2 - 500));
    const far = Math.max(...mine.map((k) => (k.lo + k.hi) / 2 + 500));
    if (!joinsAt(start) && near - start > 0) out.push(Math.round(near - start));
    if (!joinsAt(end) && end - far > 0) out.push(Math.round(end - far));
  });
  return out;
}
