/**
 * A4 board canvas (B-04, B-07 and the J-25 PDF): the page model and the layout maths shared by the
 * app, the API and the worker (A4-PLAN sections 4 and 7). Plain functions, no I/O. All numbers are
 * page units: an A4 page is 842 by 595 in landscape and 595 by 842 in portrait (prompt 62).
 *
 * Layer order is the order of the placements array, first at the back (D-A4-23). A crop is stored as
 * insets in fractions of the source image (D-A4-22); the placement box is the visible part.
 */

export type CanvasOrientation = 'landscape' | 'portrait';
export type CanvasBackground = 'ivory' | 'white' | 'charcoal';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CropInsets {
  t: number;
  r: number;
  b: number;
  l: number;
}

export type CropAspect = 'free' | '1:1' | '4:5' | '3:2' | '16:9';
export type LabelFont = 'spectral' | 'plex';
export type LabelSize = 'title' | 'heading' | 'body' | 'caption' | 'eyebrow';
export type LabelColour = 'ink' | 'graphite' | 'bronze' | 'ivory';
export type LabelAlign = 'left' | 'centre' | 'right';

export interface ItemPlacement extends Box {
  id: string;
  kind: 'item';
  item_id: string;
  crop: CropInsets | null;
  keep_proportions: boolean;
  caption: boolean;
}

export interface LabelPlacement extends Box {
  id: string;
  kind: 'label';
  text: string;
  font: LabelFont;
  size: LabelSize;
  colour: LabelColour;
  align: LabelAlign;
  caption: boolean;
}

export type Placement = ItemPlacement | LabelPlacement;

export interface CanvasDoc {
  orientation: CanvasOrientation;
  background: CanvasBackground;
  placements: Placement[];
}

/** Page sizes in page units (A4 proportion, prompt 62 canvas model). */
export const PAGE = {
  landscape: { w: 842, h: 595 },
  portrait: { w: 595, h: 842 },
} as const;

/** The page margin snap line (prompt 62.1, PROPOSED there). */
export const PAGE_MARGIN = 24;
/** Duplicate places the copy this far down and right (prompt 62.1). */
export const DUPLICATE_OFFSET = 16;
/** At least this much of a placement stays inside the pasteboard (D-A4-27). */
export const PASTEBOARD_KEEP = 24;
/** Smallest placement side, and largest as a multiple of the longer page side (A4-PLAN section 4). */
export const MIN_SIDE = 8;
export const MAX_SIDE_FACTOR = 4;
/** Largest crop inset on one side, so a crop never empties the image (D-A4-22). */
export const MAX_INSET = 0.9;
/** Zoom range, as a multiple of the fitted scale's 100 percent (prompt 62.1, 25 to 400 percent). */
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 4;

export function pageSize(orientation: CanvasOrientation): { w: number; h: number } {
  return PAGE[orientation];
}

export function emptyCanvas(): CanvasDoc {
  return { orientation: 'landscape', background: 'ivory', placements: [] };
}

/** Screen points per page unit so the page fits the view with `margin` on every side. */
export function fitScale(
  viewW: number,
  viewH: number,
  orientation: CanvasOrientation,
  margin = 16,
): number {
  const page = pageSize(orientation);
  const w = Math.max(1, viewW - margin * 2);
  const h = Math.max(1, viewH - margin * 2);
  return Math.min(w / page.w, h / page.h);
}

/** Zoom percent shown in the readout pill ("64%"), where 100 percent is one page unit per point. */
export function zoomPercent(scale: number): number {
  return Math.round(scale * 100);
}

export function clampZoom(scale: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

/** Keeps a box's size in bounds and at least PASTEBOARD_KEEP of it within one page beyond each edge. */
export function clampToPasteboard(box: Box, orientation: CanvasOrientation): Box {
  const page = pageSize(orientation);
  const maxSide = Math.max(page.w, page.h) * MAX_SIDE_FACTOR;
  const w = Math.min(maxSide, Math.max(MIN_SIDE, box.w));
  const h = Math.min(maxSide, Math.max(MIN_SIDE, box.h));
  const minX = -page.w - w + PASTEBOARD_KEEP;
  const maxX = page.w * 2 - PASTEBOARD_KEEP;
  const minY = -page.h - h + PASTEBOARD_KEEP;
  const maxY = page.h * 2 - PASTEBOARD_KEEP;
  return {
    x: Math.min(maxX, Math.max(minX, box.x)),
    y: Math.min(maxY, Math.max(minY, box.y)),
    w,
    h,
  };
}

/**
 * True when no part of the box is on the page: it rests on the pasteboard, is dimmed with "Outside
 * the page" and is never presented or exported (prompt 62.1). A box partly on the page is drawn
 * clipped at the page edge in B-07 and the PDF.
 */
export function isOutsidePage(box: Box, orientation: CanvasOrientation): boolean {
  const page = pageSize(orientation);
  return box.x >= page.w || box.y >= page.h || box.x + box.w <= 0 || box.y + box.h <= 0;
}

export function outsideCount(doc: CanvasDoc): number {
  return doc.placements.filter((p) => isOutsidePage(p, doc.orientation)).length;
}

/** The bounds of several boxes. */
export function boundsOf(boxes: Box[]): Box {
  if (boxes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bt = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bt - y };
}

// ---------------------------------------------------------------------------------------------
// Snap guides (prompt 62.1 "Snap and guides", D-A4-26)

export interface Guide {
  axis: 'x' | 'y';
  /** Page units along the axis (a vertical line for x, horizontal for y). */
  at: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/** Lines a moving box can snap to: page edges, centre lines, the margin, other boxes' edges and centres. */
export function snapLines(
  orientation: CanvasOrientation,
  others: Box[],
): { x: number[]; y: number[] } {
  const page = pageSize(orientation);
  const x = [0, PAGE_MARGIN, page.w / 2, page.w - PAGE_MARGIN, page.w];
  const y = [0, PAGE_MARGIN, page.h / 2, page.h - PAGE_MARGIN, page.h];
  for (const o of others) {
    x.push(o.x, o.x + o.w / 2, o.x + o.w);
    y.push(o.y, o.y + o.h / 2, o.y + o.h);
  }
  return { x, y };
}

function nearest(
  edges: number[],
  lines: number[],
  tolerance: number,
): { delta: number; at: number } | null {
  let best: { delta: number; at: number } | null = null;
  for (const e of edges) {
    for (const l of lines) {
      const d = l - e;
      if (Math.abs(d) <= tolerance && (!best || Math.abs(d) < Math.abs(best.delta))) {
        best = { delta: d, at: l };
      }
    }
  }
  return best;
}

/**
 * Snaps a moved box: the nearest of its left, centre and right edges to an x line, and the same for
 * y, each within `tolerance` page units. Returns the correction and the guides to draw.
 */
export function snapMove(
  box: Box,
  orientation: CanvasOrientation,
  others: Box[],
  tolerance: number,
): SnapResult {
  const lines = snapLines(orientation, others);
  const sx = nearest([box.x, box.x + box.w / 2, box.x + box.w], lines.x, tolerance);
  const sy = nearest([box.y, box.y + box.h / 2, box.y + box.h], lines.y, tolerance);
  const guides: Guide[] = [];
  if (sx) guides.push({ axis: 'x', at: sx.at });
  if (sy) guides.push({ axis: 'y', at: sy.at });
  return { dx: sx?.delta ?? 0, dy: sy?.delta ?? 0, guides };
}

/** Snap tolerance in page units for a screen tolerance in points at the current scale (D-A4-26). */
export function snapTolerance(scale: number, points = 6): number {
  return points / Math.max(scale, 0.0001);
}

/**
 * Equal spacing (the two-tick marks): true when the moving box sits between two others on an axis
 * with equal gaps, within `tolerance`. Returns the gap, or null.
 */
export function equalSpacing(
  box: Box,
  others: Box[],
  axis: 'x' | 'y',
  tolerance: number,
): number | null {
  const start = (b: Box) => (axis === 'x' ? b.x : b.y);
  const end = (b: Box) => (axis === 'x' ? b.x + b.w : b.y + b.h);
  const before = others.filter((o) => end(o) <= start(box));
  const after = others.filter((o) => start(o) >= end(box));
  for (const a of before) {
    for (const c of after) {
      const g1 = start(box) - end(a);
      const g2 = start(c) - end(box);
      if (g1 > 0 && Math.abs(g1 - g2) <= tolerance) return Math.round((g1 + g2) / 2);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Align and distribute (prompt 62.1 "Align")

export type AlignEdge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

function alignOne(box: Box, edge: AlignEdge, target: Box): Box {
  switch (edge) {
    case 'left':
      return { ...box, x: target.x };
    case 'centre':
      return { ...box, x: target.x + (target.w - box.w) / 2 };
    case 'right':
      return { ...box, x: target.x + target.w - box.w };
    case 'top':
      return { ...box, y: target.y };
    case 'middle':
      return { ...box, y: target.y + (target.h - box.h) / 2 };
    case 'bottom':
      return { ...box, y: target.y + target.h - box.h };
  }
}

/** One box aligned to the page. */
export function alignToPage<T extends Box>(
  box: T,
  edge: AlignEdge,
  orientation: CanvasOrientation,
): T {
  const page = pageSize(orientation);
  return { ...box, ...alignOne(box, edge, { x: 0, y: 0, w: page.w, h: page.h }) };
}

/** Several boxes aligned to each other (to the bounds of the selection). */
export function alignBoxes<T extends Box>(boxes: T[], edge: AlignEdge): T[] {
  const target = boundsOf(boxes);
  return boxes.map((b) => ({ ...b, ...alignOne(b, edge, target) }));
}

/**
 * Equal gaps between three or more boxes along an axis, keeping the first and last in place
 * (order by position). Fewer than three are returned unchanged.
 */
export function distribute<T extends Box & { id: string }>(boxes: T[], axis: 'x' | 'y'): T[] {
  if (boxes.length < 3) return boxes;
  const pos = (b: Box) => (axis === 'x' ? b.x : b.y);
  const size = (b: Box) => (axis === 'x' ? b.w : b.h);
  const sorted = [...boxes].sort((a, b) => pos(a) - pos(b));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = pos(last) + size(last) - pos(first);
  const total = sorted.reduce((s, b) => s + size(b), 0);
  const gap = (span - total) / (sorted.length - 1);
  const moved = new Map<string, number>();
  let cursor = pos(first);
  for (const b of sorted) {
    moved.set(b.id, cursor);
    cursor += size(b) + gap;
  }
  return boxes.map((b) =>
    axis === 'x' ? { ...b, x: moved.get(b.id)! } : { ...b, y: moved.get(b.id)! },
  );
}

// ---------------------------------------------------------------------------------------------
// Placing, sizing, cropping

/**
 * Where a new placement goes: longest side 40 percent of the page width at the item's aspect,
 * centred on `centre` (the middle of the visible part of the page), clamped to the page.
 */
export function defaultBox(
  aspect: number,
  orientation: CanvasOrientation,
  centre?: { x: number; y: number },
): Box {
  const page = pageSize(orientation);
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const longest = page.w * 0.4;
  const w = a >= 1 ? longest : longest * a;
  const h = a >= 1 ? longest / a : longest;
  const c = centre ?? { x: page.w / 2, y: page.h / 2 };
  const x = Math.min(Math.max(0, c.x - w / 2), Math.max(0, page.w - w));
  const y = Math.min(Math.max(0, c.y - h / 2), Math.max(0, page.h - h));
  return { x, y, w, h };
}

export function duplicateBox<T extends Box>(box: T): T {
  return { ...box, x: box.x + DUPLICATE_OFFSET, y: box.y + DUPLICATE_OFFSET };
}

/** Resize from a corner keeping proportions: the new width decides the height. */
export function resizeProportional<T extends Box>(box: T, newW: number): T {
  const aspect = box.w / Math.max(box.h, 0.0001);
  const w = Math.max(MIN_SIDE, newW);
  return { ...box, w, h: w / aspect };
}

/** "Smaller" and "Larger" in list view: 10 percent steps around the box centre (prompt 62.1). */
export function scaleAroundCentre<T extends Box>(box: T, factor: number): T {
  const w = Math.max(MIN_SIDE, box.w * factor);
  const h = Math.max(MIN_SIDE, box.h * factor);
  return { ...box, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

export const NO_CROP: CropInsets = { t: 0, r: 0, b: 0, l: 0 };

export function clampInsets(c: CropInsets): CropInsets {
  const f = (v: number) => Math.min(MAX_INSET, Math.max(0, Number.isFinite(v) ? v : 0));
  const t = f(c.t);
  const l = f(c.l);
  let r = f(c.r);
  let b = f(c.b);
  // Keep at least 10 percent of the image visible on each axis.
  if (l + r > MAX_INSET) r = Math.max(0, MAX_INSET - l);
  if (t + b > MAX_INSET) b = Math.max(0, MAX_INSET - t);
  return { t, r, b, l };
}

/** The visible aspect of an image of `imageAspect` (w / h) after `crop`. */
export function croppedAspect(imageAspect: number, crop: CropInsets | null): number {
  const c = crop ?? NO_CROP;
  const w = 1 - c.l - c.r;
  const h = 1 - c.t - c.b;
  return (imageAspect * w) / Math.max(h, 0.0001);
}

export function aspectValue(aspect: CropAspect): number | null {
  switch (aspect) {
    case 'free':
      return null;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:2':
      return 3 / 2;
    case '16:9':
      return 16 / 9;
  }
}

/** The largest centred crop of an image with `imageAspect` that has the target aspect. */
export function cropToAspect(imageAspect: number, target: number): CropInsets {
  if (imageAspect > target) {
    const keep = target / imageAspect;
    const side = (1 - keep) / 2;
    return clampInsets({ t: 0, b: 0, l: side, r: side });
  }
  const keep = imageAspect / target;
  const side = (1 - keep) / 2;
  return clampInsets({ t: side, b: side, l: 0, r: 0 });
}

/**
 * Applies a crop to a placement: the box keeps its width and takes the cropped aspect, so the
 * photo is never stretched (side handles on an image crop, prompt 62.1).
 */
export function boxForCrop<T extends Box>(box: T, imageAspect: number, crop: CropInsets | null): T {
  const aspect = croppedAspect(imageAspect, crop);
  return { ...box, h: box.w / Math.max(aspect, 0.0001) };
}

// ---------------------------------------------------------------------------------------------
// Layer order (D-A4-23)

export type ArrangeAction = 'forward' | 'backward' | 'front' | 'back';

export function arrange<T extends { id: string }>(
  list: T[],
  ids: string[],
  action: ArrangeAction,
): T[] {
  const set = new Set(ids);
  const picked = list.filter((p) => set.has(p.id));
  const rest = list.filter((p) => !set.has(p.id));
  if (picked.length === 0) return list;
  if (action === 'front') return [...rest, ...picked];
  if (action === 'back') return [...picked, ...rest];
  const out = [...list];
  if (action === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (set.has(out[i]!.id) && !set.has(out[i + 1]!.id)) {
        [out[i], out[i + 1]] = [out[i + 1]!, out[i]!];
      }
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (set.has(out[i]!.id) && !set.has(out[i - 1]!.id)) {
        [out[i], out[i - 1]] = [out[i - 1]!, out[i]!];
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Server checks (D-A4-05)

export const PLACEMENT_ID = /^p_[0-9a-z]{10}$/;

export interface CleanResult {
  doc: CanvasDoc;
  /** Placements dropped because their item is no longer on the board. */
  dropped: number;
}

/**
 * Drops placements whose item is not in `itemIds` and clamps every box. Used on every read and
 * write, so a board item removed elsewhere disappears from the canvas ("1 item was removed ...").
 */
export function cleanCanvas(doc: CanvasDoc, itemIds: ReadonlySet<string>): CleanResult {
  let dropped = 0;
  const placements: Placement[] = [];
  for (const p of doc.placements) {
    if (p.kind === 'item' && !itemIds.has(p.item_id)) {
      dropped += 1;
      continue;
    }
    const box = clampToPasteboard(p, doc.orientation);
    if (p.kind === 'item') {
      placements.push({ ...p, ...box, crop: p.crop ? clampInsets(p.crop) : null });
    } else {
      placements.push({ ...p, ...box });
    }
  }
  return { doc: { ...doc, placements }, dropped };
}

/** Changing orientation keeps each top-start corner (prompt 62.1); returns how many are now outside. */
export function reorient(
  doc: CanvasDoc,
  orientation: CanvasOrientation,
): { doc: CanvasDoc; outside: number } {
  const next: CanvasDoc = {
    ...doc,
    orientation,
    placements: doc.placements.map((p) => ({ ...p, ...clampToPasteboard(p, orientation) })),
  };
  return { doc: next, outside: outsideCount(next) };
}

/** Placements that are presented and exported: on the page, in layer order. */
export function presentedPlacements(doc: CanvasDoc): Placement[] {
  return doc.placements.filter((p) => !isOutsidePage(p, doc.orientation));
}

/** A short position phrase for list view and screen readers ("Top right of the page"). */
export function positionPhrase(box: Box, orientation: CanvasOrientation): string {
  if (isOutsidePage(box, orientation)) return 'Outside the page';
  const page = pageSize(orientation);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const col = cx < page.w / 3 ? 'left' : cx > (page.w * 2) / 3 ? 'right' : 'centre';
  const row = cy < page.h / 3 ? 'Top' : cy > (page.h * 2) / 3 ? 'Bottom' : 'Middle';
  if (row === 'Middle' && col === 'centre') return 'Centre of the page';
  if (row === 'Middle') return `Middle ${col} of the page`;
  return `${row} ${col} of the page`;
}
