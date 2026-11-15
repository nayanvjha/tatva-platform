import type { PlanScene } from '@tatva/contracts';
import {
  hittable,
  interiorPoint,
  type PlanAnalysis,
  pointAt,
  type SelectionItem,
} from '@tatva/design';
import type { Pt } from '../canvas/hit';

/**
 * Keyboard movement between canvas elements (DS-030, D-DS-090). The reading order is rooms by
 * position (top row first, left to right), then walls, then doors and windows, each by the
 * position of its middle. Only what can be picked is in it (hidden and locked layers are not,
 * DS-029). Alt plus an arrow moves to the nearest element in that direction instead.
 */

/** Rows are this tall when ordering by position (half a typical room, estimate). */
const ROW_MM = 1_500;

export function itemCentre(plan: PlanScene, an: PlanAnalysis, item: SelectionItem): Pt | null {
  if (item.kind === 'room') {
    const g = an.rooms.find((r) => r.room.id === item.id);
    return g?.polygon ? interiorPoint(g.polygon) : null;
  }
  if (item.kind === 'wall') {
    const w = an.walls.get(item.id);
    return w ? pointAt(w, w.length_mm / 2) : null;
  }
  if (item.kind === 'opening') {
    const o = an.openings.find((x) => x.opening.id === item.id);
    return o?.centre ?? null;
  }
  if (item.kind === 'furniture') {
    const f = plan.furniture.find((x) => x.id === item.id);
    return f ? { x: f.x_mm, y: f.y_mm } : null;
  }
  return null;
}

function byPosition(a: Pt, b: Pt): number {
  const ra = Math.round(a.y / ROW_MM);
  const rb = Math.round(b.y / ROW_MM);
  return ra !== rb ? ra - rb : a.x - b.x || a.y - b.y;
}

/** Every element a keyboard user can move to, in reading order. */
export function readingOrder(
  plan: PlanScene,
  an: PlanAnalysis,
  /** BF-090: furniture pieces come last, only while furniture is switched on. */
  furniture = false,
): SelectionItem[] {
  const group = (items: SelectionItem[]) =>
    items
      .map((it) => ({ it, c: itemCentre(plan, an, it) }))
      .filter((x): x is { it: SelectionItem; c: Pt } => x.c !== null)
      .sort((a, b) => byPosition(a.c, b.c))
      .map((x) => x.it);
  const rooms = group(
    an.rooms.filter((r) => r.polygon).map((r): SelectionItem => ({ kind: 'room', id: r.room.id })),
  );
  const walls = group(plan.walls.map((w): SelectionItem => ({ kind: 'wall', id: w.id })));
  const openings = group(
    an.openings
      .filter((o) => o.wall)
      .map((o): SelectionItem => ({ kind: 'opening', id: o.opening.id })),
  );
  const pieces = furniture
    ? group(plan.furniture.map((f): SelectionItem => ({ kind: 'furniture', id: f.id })))
    : [];
  return hittable(plan, [...rooms, ...walls, ...openings, ...pieces]);
}

export type Direction = 'left' | 'right' | 'up' | 'down';

/**
 * The nearest element in a direction from `from`: within 60 degrees either side of the
 * direction, the one with the least distance plus twice its sideways offset. Null at the edge.
 */
export function nearestInDirection(
  plan: PlanScene,
  an: PlanAnalysis,
  items: readonly SelectionItem[],
  from: Pt,
  dir: Direction,
  skip: SelectionItem | null,
): SelectionItem | null {
  const v =
    dir === 'left'
      ? { x: -1, y: 0 }
      : dir === 'right'
        ? { x: 1, y: 0 }
        : dir === 'up'
          ? { x: 0, y: -1 }
          : { x: 0, y: 1 };
  let best: SelectionItem | null = null;
  let bestScore = Infinity;
  for (const it of items) {
    if (skip && it.kind === skip.kind && it.id === skip.id) continue;
    const c = itemCentre(plan, an, it);
    if (!c) continue;
    const dx = c.x - from.x;
    const dy = c.y - from.y;
    const along = dx * v.x + dy * v.y;
    if (along <= 1) continue;
    const across = Math.abs(dx * v.y - dy * v.x);
    if (across > along * Math.tan(Math.PI / 3)) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}

export const sameItem = (a: SelectionItem | null, b: SelectionItem | null) =>
  !!a && !!b && a.kind === b.kind && a.id === b.id;
