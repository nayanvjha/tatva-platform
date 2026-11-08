import type { Point } from '../../geometry';
import { polygonOverlapArea } from '../offset';
import { polyArea } from './geom';
import type { Cell } from './layout';
import type { Programme } from './programme';

/**
 * Wet stacking (DS-021 sub-task 7): how much of the wet-room floor on an upper floor (bathrooms,
 * kitchen, utility) sits over wet-room floor on the floor below: overlap area over upper wet
 * area. Higher means shorter vertical pipe runs. Every floor shares one local frame, so cells
 * compare directly. A plain measure of position, not a plumbing design.
 */

/** A room counts as "over a wet room" when at least this share of it is (Tatva assumption). */
export const STACKED_ROOM_SHARE = 0.5;

export interface WetPiece {
  room: string;
  name: string;
  poly: Point[];
}

/** The wet rooms' cells of a layout. */
export function wetPieces(cells: readonly Cell[], p: Programme): WetPiece[] {
  const wet = new Map(p.rooms.filter((r) => r.wet).map((r) => [r.id, r.name]));
  return cells
    .filter((c) => wet.has(c.room) && c.poly.length >= 3)
    .map((c) => ({ room: c.room, name: wet.get(c.room)!, poly: c.poly }));
}

export interface StackResult {
  /** Upper wet area over lower wet area, 0 to 1; null when the upper floor has no wet room. */
  ratio: number | null;
  upper_mm2: number;
  overlap_mm2: number;
  /** Per upper wet room: its share over a wet room below. */
  rooms: { room: string; name: string; share: number }[];
}

export function wetStacking(upper: readonly WetPiece[], lower: readonly WetPiece[]): StackResult {
  const byRoom = new Map<string, { name: string; area: number; over: number }>();
  let upperArea = 0;
  let overlap = 0;
  for (const u of upper) {
    const a = polyArea(u.poly);
    let o = 0;
    for (const l of lower) o += polygonOverlapArea(u.poly, l.poly);
    o = Math.min(o, a);
    upperArea += a;
    overlap += o;
    const e = byRoom.get(u.room) ?? { name: u.name, area: 0, over: 0 };
    e.area += a;
    e.over += o;
    byRoom.set(u.room, e);
  }
  return {
    ratio: upperArea > 0 ? overlap / upperArea : null,
    upper_mm2: upperArea,
    overlap_mm2: overlap,
    rooms: [...byRoom.entries()].map(([room, e]) => ({
      room,
      name: e.name,
      share: e.area > 0 ? e.over / e.area : 0,
    })),
  };
}

/** The home's stacking over every upper floor (each against the floor directly below). */
export function homeStacking(floors: readonly StackResult[]): StackResult {
  const upper = floors.reduce((s, f) => s + f.upper_mm2, 0);
  const over = floors.reduce((s, f) => s + f.overlap_mm2, 0);
  return {
    ratio: upper > 0 ? over / upper : null,
    upper_mm2: upper,
    overlap_mm2: over,
    rooms: floors.flatMap((f) => f.rooms),
  };
}

/** The plain reason for the home's stacking (sub-task 7). */
export function stackingReason(home: StackResult): { tone: 'good' | 'bad'; text: string } | null {
  if (home.ratio === null || !home.rooms.length) return null;
  const n = home.rooms.length;
  const over = home.rooms.filter((r) => r.share >= STACKED_ROOM_SHARE).length;
  const pct = Math.round(home.ratio * 100);
  if (over === n)
    return {
      tone: 'good',
      text:
        n === 1
          ? `The upper wet room sits over a wet room below: shorter pipes (${pct} per cent of its floor)`
          : n === 2
            ? `Both upper wet rooms sit over wet rooms below: shorter pipes (${pct} per cent of their floor)`
            : `All ${n} upper wet rooms sit over wet rooms below: shorter pipes (${pct} per cent of their floor)`,
    };
  if (over === 0)
    return {
      tone: 'bad',
      text: `No upper wet room sits over a wet room below: longer pipes (${pct} per cent overlap)`,
    };
  return {
    tone: 'bad',
    text: `${over} of ${n} upper wet rooms sit over wet rooms below: some pipes run longer (${pct} per cent overlap)`,
  };
}
