import { breakpoint, space, typography } from '@/theme';

/**
 * Pure layout maths for the Canvas masonry (prompt 60 §60.5, resolution R8): two columns under
 * 768 wide, three from 768, never four; 16 outer gutter, 12 gap. No React here, so the list
 * component (FlatList today, FlashList in MB-2) can change without touching the placement.
 */
export const MASONRY_OUTER = space[16];
export const MASONRY_GAP = space[12];

/** Width over height, clamped to 3:4 (portrait) and 4:3 (landscape): prompt 60 §60.5. */
export const MIN_ASPECT = 3 / 4;
export const MAX_ASPECT = 4 / 3;

/** Two caption lines in Plex 13 plus the 4 gap under a tile: the height the layout reserves. */
export const CAPTION_RESERVE = space[4] + typography.caption.lineHeight * 2;

export function columnsFor(windowWidth: number): 2 | 3 {
  return windowWidth >= breakpoint.md ? 3 : 2;
}

/** Aspect (width over height) of a stored image, clamped; bad input gives a square. */
export function clampAspect(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 1;
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, width / height));
}

export function columnWidth(windowWidth: number, columns: number): number {
  const inner = windowWidth - MASONRY_OUTER * 2 - MASONRY_GAP * (columns - 1);
  return Math.max(0, inner / columns);
}

export interface Placed<T> {
  item: T;
  /** Position in the input list: the server order, which is the reading order. */
  index: number;
  column: number;
}

/**
 * Shortest-column-first placement. Each next item goes to the column with the least height so
 * far (ties go to the left-most column), which keeps the bottom edge even and opens no gap. An
 * item is `width / aspect + extra` tall, `extra` being the fixed caption reserve.
 */
export function distribute<T extends { aspect: number }>(
  items: readonly T[],
  columns: number,
  colWidth: number,
  extra = 0,
): { placed: Placed<T>[]; heights: number[] } {
  const heights = Array.from({ length: columns }, () => 0);
  const placed: Placed<T>[] = [];
  items.forEach((item, index) => {
    let column = 0;
    for (let c = 1; c < columns; c += 1) if (heights[c]! < heights[column]!) column = c;
    heights[column]! += colWidth / clampAspect(item.aspect, 1) + extra + MASONRY_GAP;
    placed.push({ item, index, column });
  });
  return { placed, heights };
}

/** The same placement grouped as arrays per column, each in server order. */
export function toColumns<T>(placed: readonly Placed<T>[], columns: number): Placed<T>[][] {
  const out: Placed<T>[][] = Array.from({ length: columns }, () => []);
  for (const p of placed) out[p.column]!.push(p);
  return out;
}
