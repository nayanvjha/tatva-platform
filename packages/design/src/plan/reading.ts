/**
 * G-21: a drawing read into walls, openings and room-name hints, before it becomes a plan. Shared by
 * the DXF reader (`../dxf/read.ts`), the PDF vector reader (web, line operators from pdf.js) and,
 * through `fromDetected`, the raster wall finder (`./detect.ts`). Pure and deterministic; nothing is
 * sent anywhere. Every result keeps a confidence from 0 to 1 and is placed with provenance
 * `extracted` (the plan contract already carries `source` and `confidence`, so `plan-2` is unchanged).
 * A reading never sets a dimension the drawing did not give: without known units the person sets the
 * scale in the existing capture step.
 */

import type { RoomType } from '@tatva/contracts';

export interface ReadSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer?: string;
}

export interface ReadWall {
  /** Centre line ends, in millimetres when `mm_per_unit` is known, otherwise in drawing units. */
  a: { x: number; y: number };
  b: { x: number; y: number };
  thickness: number;
  confidence: number;
}

export interface ReadOpening {
  /** Index into `walls`. */
  wall: number;
  kind: 'door' | 'window' | 'opening';
  /** From the wall's start (a) to the opening's centre, in the reading's units. */
  offset: number;
  width: number;
  confidence: number;
}

export interface ReadLabel {
  text: string;
  at: { x: number; y: number };
}

export type ReadingSource = 'dxf' | 'pdf_vector' | 'image' | 'sketch';

export interface PlanReading {
  source: ReadingSource;
  /** Millimetres per drawing unit when the file says (DXF `$INSUNITS`, or a "Units: millimetres" note). */
  mm_per_unit: number | null;
  walls: ReadWall[];
  openings: ReadOpening[];
  labels: ReadLabel[];
  /** Plain-language notes for the review screen (paper space only, curved walls, units missing). */
  warnings: string[];
}

export interface PairOptions {
  /** Thinnest and thickest wall, in the segments' units. */
  minThickness: number;
  maxThickness: number;
  /** Shortest wall kept. */
  minLength: number;
  /** Angle tolerance for "parallel", in degrees. */
  angleTolDeg?: number;
  /** Confidence multiplier for these segments (a matched wall layer reads surer than an unnamed one). */
  layerConfidence?: (layer: string | undefined) => number;
}

const len = (s: ReadSeg) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

/** Joins segments that continue each other in a straight line (a polyline drawn in pieces). */
export function mergeCollinear(segs: readonly ReadSeg[], tol: number): ReadSeg[] {
  const out: ReadSeg[] = [];
  const used = new Set<number>();
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    let cur = { ...segs[i]! };
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < segs.length; j++) {
        if (j === i || used.has(j)) continue;
        const o = segs[j]!;
        if (o.layer !== cur.layer) continue;
        const joined = joinTwo(cur, o, tol);
        if (joined) {
          cur = joined;
          used.add(j);
          grew = true;
        }
      }
    }
    used.add(i);
    out.push(cur);
  }
  return out;
}

function joinTwo(a: ReadSeg, b: ReadSeg, tol: number): ReadSeg | null {
  const la = len(a);
  const lb = len(b);
  if (la < 1e-6 || lb < 1e-6) return null;
  const ux = (a.x2 - a.x1) / la;
  const uy = (a.y2 - a.y1) / la;
  // Parallel and on the same line.
  const cross = Math.abs(ux * (b.y2 - b.y1) - uy * (b.x2 - b.x1)) / lb;
  if (cross > 0.01) return null;
  const off = Math.abs(-uy * (b.x1 - a.x1) + ux * (b.y1 - a.y1));
  if (off > tol) return null;
  const t = (x: number, y: number) => (x - a.x1) * ux + (y - a.y1) * uy;
  const ts = [0, la, t(b.x1, b.y1), t(b.x2, b.y2)];
  const [ta0, ta1] = [0, la];
  const [tb0, tb1] = [Math.min(ts[2]!, ts[3]!), Math.max(ts[2]!, ts[3]!)];
  // Touching or overlapping (a gap up to `tol`).
  if (tb0 > ta1 + tol || tb1 < ta0 - tol) return null;
  const lo = Math.min(...ts);
  const hi = Math.max(...ts);
  return {
    x1: a.x1 + ux * lo,
    y1: a.y1 + uy * lo,
    x2: a.x1 + ux * hi,
    y2: a.y1 + uy * hi,
    ...(a.layer ? { layer: a.layer } : {}),
  };
}

/**
 * Walls from pairs of parallel lines (the two faces of a wall), the way CAD drawings show them. Each
 * line pairs with its nearest parallel partner within the thickness range whose run overlaps it; the
 * wall's centre line runs over the overlap. Confidence grows with the overlap and the layer match.
 */
export function pairWalls(segs: readonly ReadSeg[], o: PairOptions): ReadWall[] {
  const tol = Math.cos(((o.angleTolDeg ?? 2) * Math.PI) / 180);
  const lines = segs.filter((s) => len(s) >= o.minLength);
  const taken = new Set<number>();
  const walls: ReadWall[] = [];
  const order = lines.map((s, i) => ({ i, l: len(s) })).sort((p, q) => q.l - p.l);
  for (const { i } of order) {
    if (taken.has(i)) continue;
    const a = lines[i]!;
    const la = len(a);
    const ux = (a.x2 - a.x1) / la;
    const uy = (a.y2 - a.y1) / la;
    let best: { j: number; d: number; t0: number; t1: number } | null = null;
    for (let j = 0; j < lines.length; j++) {
      if (j === i || taken.has(j)) continue;
      const b = lines[j]!;
      const lb = len(b);
      const dot = Math.abs((ux * (b.x2 - b.x1) + uy * (b.y2 - b.y1)) / lb);
      if (dot < tol) continue;
      const d = Math.abs(-uy * (b.x1 - a.x1) + ux * (b.y1 - a.y1));
      if (d < o.minThickness || d > o.maxThickness) continue;
      const tb = [(b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy, (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy];
      const t0 = Math.max(0, Math.min(...tb));
      const t1 = Math.min(la, Math.max(...tb));
      if (t1 - t0 < Math.max(o.minLength, 0.5 * Math.min(la, lb))) continue;
      if (!best || d < best.d) best = { j, d, t0, t1 };
    }
    if (!best) continue;
    const b = lines[best.j]!;
    taken.add(i);
    taken.add(best.j);
    // The side of `a` that `b` lies on, so the centre line sits half a thickness towards it.
    const side = Math.sign(-uy * (b.x1 - a.x1) + ux * (b.y1 - a.y1)) || 1;
    const nx = -uy * side * (best.d / 2);
    const ny = ux * side * (best.d / 2);
    const overlap = (best.t1 - best.t0) / Math.max(la, len(b));
    const layerK = o.layerConfidence ? o.layerConfidence(a.layer) : 1;
    walls.push({
      a: { x: a.x1 + ux * best.t0 + nx, y: a.y1 + uy * best.t0 + ny },
      b: { x: a.x1 + ux * best.t1 + nx, y: a.y1 + uy * best.t1 + ny },
      thickness: best.d,
      confidence: round2(Math.min(1, (0.55 + 0.45 * overlap) * layerK)),
    });
  }
  return walls;
}

/**
 * Wall pieces on one line with the same thickness, broken only where the drawing cut them for a door
 * or window, become one wall (Plan Studio cuts walls at openings when it writes DXF, D-DS-217).
 */
export function joinWallPieces(
  walls: readonly ReadWall[],
  maxGap: number,
  tol: number,
): ReadWall[] {
  const out: ReadWall[] = [];
  const used = new Set<number>();
  for (let i = 0; i < walls.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    let cur = walls[i]!;
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < walls.length; j++) {
        if (used.has(j)) continue;
        const w = walls[j]!;
        if (Math.abs(w.thickness - cur.thickness) > tol) continue;
        const s = joinTwo(
          { x1: cur.a.x, y1: cur.a.y, x2: cur.b.x, y2: cur.b.y },
          { x1: w.a.x, y1: w.a.y, x2: w.b.x, y2: w.b.y },
          maxGap,
        );
        if (!s) continue;
        used.add(j);
        grew = true;
        cur = {
          a: { x: s.x1, y: s.y1 },
          b: { x: s.x2, y: s.y2 },
          thickness: cur.thickness,
          confidence: Math.min(cur.confidence, w.confidence),
        };
      }
    }
    out.push(cur);
  }
  return out;
}

/**
 * As `joinWallPieces`, and also returns each bridged gap: in a drawing, a wall cut on its own line is
 * a door, window or opening (the caller decides which from what is drawn in the gap).
 */
export function joinWallPiecesWithGaps(
  walls: readonly ReadWall[],
  maxGap: number,
  tol: number,
): { walls: ReadWall[]; gaps: { wall: number; offset: number; width: number }[] } {
  const joined = joinWallPieces(walls, maxGap, tol);
  const gaps: { wall: number; offset: number; width: number }[] = [];
  joined.forEach((w, wi) => {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (L === 0) return;
    const ux = (w.b.x - w.a.x) / L;
    const uy = (w.b.y - w.a.y) / L;
    const spans = walls
      .filter((p) => Math.abs(p.thickness - w.thickness) <= tol)
      .map((p) => {
        const off = Math.max(
          Math.abs(-uy * (p.a.x - w.a.x) + ux * (p.a.y - w.a.y)),
          Math.abs(-uy * (p.b.x - w.a.x) + ux * (p.b.y - w.a.y)),
        );
        const t0 = (p.a.x - w.a.x) * ux + (p.a.y - w.a.y) * uy;
        const t1 = (p.b.x - w.a.x) * ux + (p.b.y - w.a.y) * uy;
        return { off, lo: Math.min(t0, t1), hi: Math.max(t0, t1) };
      })
      .filter((sp) => sp.off <= tol * 2 && sp.hi >= -tol && sp.lo <= L + tol)
      .sort((a, b) => a.lo - b.lo);
    let reach = spans[0]?.hi ?? 0;
    for (const sp of spans.slice(1)) {
      if (sp.lo > reach + tol)
        gaps.push({ wall: wi, offset: (reach + sp.lo) / 2, width: sp.lo - reach });
      reach = Math.max(reach, sp.hi);
    }
  });
  return { walls: joined, gaps };
}

/** The wall a short segment (an opening line, a door block's position) lies on, with its offset. */
export function onWall(
  walls: readonly ReadWall[],
  p: { x: number; y: number },
): { wall: number; offset: number; distance: number } | null {
  let best: { wall: number; offset: number; distance: number } | null = null;
  walls.forEach((w, i) => {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (L === 0) return;
    const ux = (w.b.x - w.a.x) / L;
    const uy = (w.b.y - w.a.y) / L;
    const t = (p.x - w.a.x) * ux + (p.y - w.a.y) * uy;
    if (t < 0 || t > L) return;
    const d = Math.abs(-uy * (p.x - w.a.x) + ux * (p.y - w.a.y));
    if (d > w.thickness) return;
    if (!best || d < best.distance) best = { wall: i, offset: t, distance: d };
  });
  return best;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The three review bands (G-21 task 5): words, never a raw number. Cut-offs come from settings. */
export type ConfidenceBand = 'high' | 'check' | 'low';
export interface BandCutoffs {
  high: number;
  low: number;
}
/** Starting cut-offs, estimates set at build; staff calibrate them in `plans.input` (seed 083). */
export const DEFAULT_BAND_CUTOFFS: BandCutoffs = { high: 0.8, low: 0.5 };

export function confidenceBand(
  confidence: number | null | undefined,
  cut: BandCutoffs = DEFAULT_BAND_CUTOFFS,
): ConfidenceBand {
  if (confidence === null || confidence === undefined) return 'high';
  if (confidence >= cut.high) return 'high';
  if (confidence < cut.low) return 'low';
  return 'check';
}

export const BAND_WORDS: Record<ConfidenceBand, string> = {
  high: 'Read clearly',
  check: 'Check this',
  low: 'Not sure',
};

/** The precision label every uploaded plan carries (G-21 task 10). */
export const UPLOAD_PRECISION_LABEL =
  'Read from your drawing. Check every wall against the real home.';

/** Room-name hints: short words on the drawing that name a room type, never a size. */
const ROOM_WORDS: [RegExp, RoomType][] = [
  [/\b(living|lounge|hall|drawing)\b/i, 'living'],
  [/\b(kitchen|kit)\b/i, 'kitchen'],
  [/\b(dining)\b/i, 'dining'],
  [/\b(master)\b/i, 'master_bedroom'],
  [/\b(bed(room)?|br)\b/i, 'bedroom'],
  [/\b(toilet|bath(room)?|wc|w\.c\.)\b/i, 'bathroom'],
  [/\b(pooja|puja|prayer)\b/i, 'pooja'],
  [/\b(balcony|sit-?out|verandah?)\b/i, 'balcony'],
  [/\b(utility|wash)\b/i, 'utility'],
  [/\b(foyer|entrance|entry)\b/i, 'foyer'],
  [/\b(study|office)\b/i, 'study'],
];

/** A label's room type when its words name one; dimensions ("12'x10'", "3600") are never read. */
export function roomTypeHint(text: string): RoomType | null {
  for (const [re, type] of ROOM_WORDS) if (re.test(text)) return type;
  return null;
}

/**
 * G-21: rotated drawings. A drawing scanned or exported at an angle reads with every wall leaning
 * the same way. `dominantWallAngle` finds that lean from the read walls (each weighted by its
 * length; walls at right angles agree, so the angle is taken over a quarter turn), and
 * `rotateReading` turns the whole reading about its middle, so "Straighten" turns it by minus the
 * lean and the quarter turns put the drawing's top where the person wants it. Openings keep their
 * places because they are held as distances along their walls.
 */

/** Below this lean (degrees) a reading counts as straight already (a drawing choice). */
export const STRAIGHT_TOL_DEG = 0.5;

/**
 * The dominant wall angle in degrees, from -45 (inclusive) to 45 (exclusive): how far the main walls
 * lean from the sheet's axes. Null when there are no walls with a length.
 */
export function dominantWallAngle(walls: readonly Pick<ReadWall, 'a' | 'b'>[]): number | null {
  let c = 0;
  let s = 0;
  for (const w of walls) {
    const dx = w.b.x - w.a.x;
    const dy = w.b.y - w.a.y;
    const L = Math.hypot(dx, dy);
    if (L === 0) continue;
    const t = 4 * Math.atan2(dy, dx);
    c += L * Math.cos(t);
    s += L * Math.sin(t);
  }
  if (Math.hypot(c, s) < 1e-9) return null;
  let deg = (Math.atan2(s, c) * 180) / Math.PI / 4;
  if (deg >= 45) deg -= 90;
  if (deg < -45) deg += 90;
  // `+ 0` turns a negative zero into zero.
  return Math.round(deg * 100) / 100 + 0;
}

/** The middle of the reading's walls (and labels when there are no walls). */
function readingCentre(r: Pick<PlanReading, 'walls' | 'labels'>): { x: number; y: number } {
  const pts = r.walls.length ? r.walls.flatMap((w) => [w.a, w.b]) : r.labels.map((l) => l.at);
  if (!pts.length) return { x: 0, y: 0 };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/**
 * The reading turned by `deg` degrees about its middle (positive turns x towards y). Quarter turns
 * are exact (coordinates swap, no rounding), so four of them give back the same reading. Walls'
 * thickness and confidence, openings and warnings are unchanged.
 */
export function rotateReading(r: PlanReading, deg: number): PlanReading {
  const q = Math.round(deg / 90);
  const quarter = Math.abs(deg - q * 90) < 1e-9;
  if (quarter && ((q % 4) + 4) % 4 === 0) return r;
  const o = readingCentre(r);
  let turn: (p: { x: number; y: number }) => { x: number; y: number };
  if (quarter) {
    const k = ((q % 4) + 4) % 4;
    turn = (p) => {
      const dx = p.x - o.x;
      const dy = p.y - o.y;
      if (k === 1) return { x: o.x - dy, y: o.y + dx };
      if (k === 2) return { x: o.x - dx, y: o.y - dy };
      return { x: o.x + dy, y: o.y - dx };
    };
  } else {
    const t = (deg * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    turn = (p) => {
      const dx = p.x - o.x;
      const dy = p.y - o.y;
      return { x: o.x + dx * cos - dy * sin, y: o.y + dx * sin + dy * cos };
    };
  }
  return {
    ...r,
    walls: r.walls.map((w) => ({ ...w, a: turn(w.a), b: turn(w.b) })),
    labels: r.labels.map((l) => ({ ...l, at: turn(l.at) })),
  };
}

/** The reading turned so its dominant walls run along the sheet's axes (unchanged when straight). */
export function straightenReading(r: PlanReading): { reading: PlanReading; turned_deg: number } {
  const lean = dominantWallAngle(r.walls);
  if (lean === null || Math.abs(lean) < STRAIGHT_TOL_DEG) return { reading: r, turned_deg: 0 };
  return { reading: rotateReading(r, -lean), turned_deg: -lean };
}
