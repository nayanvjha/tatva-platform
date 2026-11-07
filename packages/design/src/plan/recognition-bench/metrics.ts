import type { LabelOpeningKind, LabelWall, RecognitionLabel } from './labels';

/**
 * DS-022 recognition metrics (D-DS-075): pure functions that score any recogniser's output against
 * a `RecognitionLabel`. Runtime is measured by the runner, never here.
 */

/** What a recogniser returns for one image, in that image's pixels. */
export interface RecognitionPrediction {
  walls: (LabelWall & { confidence?: number })[];
  openings: {
    kind: LabelOpeningKind;
    /** Index into `walls` of this prediction. */
    wall_index: number;
    centre_px: [number, number];
    width_px: number;
  }[];
  /** Millimetres per pixel, or null when the recogniser does not estimate a scale. */
  mm_per_px: number | null;
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Proposed defaults (D-DS-075): ends within 2% of the longest side, angle within 5 degrees. */
export const WALL_MATCH_DEFAULTS = { endTolFraction: 0.02, angleTolDeg: 5 } as const;
/** Masks are drawn at the image size, or scaled down so the longest side is 1,024 px. */
export const MASK_LONGEST_PX = 1_024;

function paintWalls(mask: Uint8Array, w: number, h: number, walls: LabelWall[], k: number) {
  for (const wall of walls) {
    const x1 = wall.x1 * k;
    const y1 = wall.y1 * k;
    const x2 = wall.x2 * k;
    const y2 = wall.y2 * k;
    // At least one mask pixel wide, so a thin wall still counts.
    const r = Math.max(0.5, (wall.thickness_px * k) / 2);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const minX = Math.max(0, Math.floor(Math.min(x1, x2) - r));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2) + r));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2) - r));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2) + r));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        // Butt ends: the band stops at the segment ends (no round caps).
        const t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
        if (t < 0 || t > 1) continue;
        const ex = x1 + t * dx - px;
        const ey = y1 + t * dy - py;
        if (ex * ex + ey * ey <= r * r) mask[y * w + x] = 1;
      }
    }
  }
}

export interface MaskScores {
  iou: number;
  /** Share of predicted wall pixels that lie on a labelled wall. */
  precision: number;
  /** Share of labelled wall pixels covered by a predicted wall. */
  recall: number;
}

/** Rasterises both wall sets as thick lines and compares the masks. */
export function wallMaskScores(
  label: Pick<RecognitionLabel, 'walls'>,
  predicted: Pick<RecognitionPrediction, 'walls'>,
  size: ImageSize,
): MaskScores {
  const k = Math.min(1, MASK_LONGEST_PX / Math.max(size.width, size.height));
  const w = Math.max(1, Math.round(size.width * k));
  const h = Math.max(1, Math.round(size.height * k));
  const a = new Uint8Array(w * h);
  const b = new Uint8Array(w * h);
  paintWalls(a, w, h, label.walls, k);
  paintWalls(b, w, h, predicted.walls, k);
  let inter = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    na += a[i]!;
    nb += b[i]!;
    inter += a[i]! & b[i]!;
  }
  const union = na + nb - inter;
  return {
    iou: union === 0 ? 1 : inter / union,
    precision: nb === 0 ? (na === 0 ? 1 : 0) : inter / nb,
    recall: na === 0 ? (nb === 0 ? 1 : 0) : inter / na,
  };
}

/** Wall intersection over union, 0 to 1 (1 when both sets are empty). */
export function wallIoU(
  label: Pick<RecognitionLabel, 'walls'>,
  predicted: Pick<RecognitionPrediction, 'walls'>,
  size: ImageSize,
): number {
  return wallMaskScores(label, predicted, size).iou;
}

export interface WallMatchOptions {
  /** End tolerance in pixels; default 2% of the image's longest side. */
  endTolPx?: number;
  /** Angle tolerance in degrees; default 5. */
  angleTolDeg?: number;
}

export interface WallMatchResult {
  matched: number;
  labelled: number;
  predicted: number;
  precision: number;
  recall: number;
  f1: number;
  /** [label wall index, predicted wall index] pairs. */
  pairs: [number, number][];
}

const angleOf = (w: LabelWall) => Math.atan2(w.y2 - w.y1, w.x2 - w.x1);

/** Undirected angle between two walls, 0 to 90 degrees. */
export function angleBetweenDeg(a: LabelWall, b: LabelWall): number {
  let d = Math.abs(angleOf(a) - angleOf(b)) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
}

/** The larger end distance under the better of the two end pairings. */
export function endDistance(a: LabelWall, b: LabelWall): number {
  const d = (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x1 - x2, y1 - y2);
  const same = Math.max(d(a.x1, a.y1, b.x1, b.y1), d(a.x2, a.y2, b.x2, b.y2));
  const swap = Math.max(d(a.x1, a.y1, b.x2, b.y2), d(a.x2, a.y2, b.x1, b.y1));
  return Math.min(same, swap);
}

/**
 * One-to-one wall matching. A pair is a candidate when both ends are within `endTolPx` and the
 * angle is within `angleTolDeg`; candidates are taken greedily, closest first (deterministic,
 * not an optimal assignment; recorded in D-DS-075).
 */
export function wallMatch(
  label: Pick<RecognitionLabel, 'walls' | 'image'>,
  predicted: Pick<RecognitionPrediction, 'walls'>,
  options: WallMatchOptions = {},
): WallMatchResult {
  const longest = Math.max(label.image.width, label.image.height);
  const endTol = options.endTolPx ?? WALL_MATCH_DEFAULTS.endTolFraction * longest;
  const angleTol = options.angleTolDeg ?? WALL_MATCH_DEFAULTS.angleTolDeg;
  const cands: { i: number; j: number; cost: number }[] = [];
  label.walls.forEach((a, i) =>
    predicted.walls.forEach((b, j) => {
      const cost = endDistance(a, b);
      if (cost <= endTol && angleBetweenDeg(a, b) <= angleTol) cands.push({ i, j, cost });
    }),
  );
  cands.sort((p, q) => p.cost - q.cost || p.i - q.i || p.j - q.j);
  const usedI = new Set<number>();
  const usedJ = new Set<number>();
  const pairs: [number, number][] = [];
  for (const c of cands) {
    if (usedI.has(c.i) || usedJ.has(c.j)) continue;
    usedI.add(c.i);
    usedJ.add(c.j);
    pairs.push([c.i, c.j]);
  }
  const L = label.walls.length;
  const P = predicted.walls.length;
  const m = pairs.length;
  const precision = P === 0 ? (L === 0 ? 1 : 0) : m / P;
  const recall = L === 0 ? 1 : m / L;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { matched: m, labelled: L, predicted: P, precision, recall, f1, pairs };
}

export interface OpeningRecallResult {
  matched: number;
  labelled: number;
  /** matched / labelled, or null when the image has no labelled openings. */
  recall: number | null;
}

/**
 * Share of labelled openings matched by a predicted opening of the same kind, on a predicted wall
 * matched to the labelled opening's wall, with its centre within half the labelled width.
 * One-to-one.
 */
export function openingRecall(
  label: Pick<RecognitionLabel, 'walls' | 'image' | 'openings'>,
  predicted: Pick<RecognitionPrediction, 'walls' | 'openings'>,
  options: WallMatchOptions = {},
): OpeningRecallResult {
  const n = label.openings.length;
  if (n === 0) return { matched: 0, labelled: 0, recall: null };
  const wallPair = new Map(wallMatch(label, predicted, options).pairs);
  const used = new Set<number>();
  let matched = 0;
  for (const lo of label.openings) {
    const pw = wallPair.get(lo.wall_index);
    if (pw === undefined) continue;
    let best = -1;
    let bestD = Infinity;
    predicted.openings.forEach((po, j) => {
      if (used.has(j) || po.kind !== lo.kind || po.wall_index !== pw) return;
      const d = Math.hypot(po.centre_px[0] - lo.centre_px[0], po.centre_px[1] - lo.centre_px[1]);
      if (d <= lo.width_px / 2 && d < bestD) {
        best = j;
        bestD = d;
      }
    });
    if (best >= 0) {
      used.add(best);
      matched++;
    }
  }
  return { matched, labelled: n, recall: matched / n };
}

/** Absolute relative scale error as a percentage, or null when no scale was predicted. */
export function scaleError(
  label: Pick<RecognitionLabel, 'scale'>,
  predictedMmPerPx: number | null,
): number | null {
  const truth = label.scale.mm_per_px;
  if (predictedMmPerPx === null || truth === null || truth <= 0) return null;
  return (Math.abs(predictedMmPerPx - truth) / truth) * 100;
}
