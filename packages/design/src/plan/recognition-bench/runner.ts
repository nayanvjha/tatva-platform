import { type GreyImage, detectWalls, joinWallEnds } from '../detect';
import type { RecognitionLabel } from './labels';
import {
  type RecognitionPrediction,
  openingRecall,
  scaleError,
  wallMaskScores,
  wallMatch,
} from './metrics';
import { downsize } from './raster';

/**
 * DS-022 recognisers and scoring. A recogniser is a named function from a grey image to a
 * prediction. The Node runner (`scripts/recognition-benchmark.mjs`) runs it in a worker thread so
 * one that passes 30 s on an image can be stopped (the PS-1 30 s rule).
 */

export interface Recogniser {
  name: string;
  description: string;
  run(img: GreyImage): RecognitionPrediction;
}

/**
 * The PS-1 wall finder exactly as `findWalls` in `apps/web/src/components/plan-studio/upload.ts`
 * runs it: downsize to a 1,600 px longest side, `detectWalls`, `joinWallEnds` with a tolerance of
 * 1% of the shorter side (at least 4 px), then back to image pixels. No openings, no scale.
 * The web downsizes with the canvas (bilinear); this uses an area average, which matters only for
 * images over 1,600 px (none in recognition-v0).
 */
export const PS1_WALL_FINDER: Recogniser = {
  name: 'ps1',
  description: 'PS-1 wall finder: detectWalls + joinWallEnds (packages/design/src/plan/detect.ts)',
  run(img) {
    const { image, k } = downsize(img, 1_600);
    const tol = Math.max(4, Math.round(Math.min(image.width, image.height) * 0.01));
    const walls = joinWallEnds(detectWalls(image), tol).map((d) => ({
      x1: d.x1 / k,
      y1: d.y1 / k,
      x2: d.x2 / k,
      y2: d.y2 / k,
      thickness_px: d.thickness_px / k,
      confidence: d.confidence,
    }));
    return { walls, openings: [], mm_per_px: null };
  },
};

/** A recogniser that finds nothing: the floor every real recogniser must beat. */
export const EMPTY_RECOGNISER: Recogniser = {
  name: 'empty',
  description: 'Finds nothing (floor)',
  run: () => ({ walls: [], openings: [], mm_per_px: null }),
};

export const RECOGNISERS: Record<string, Recogniser> = {
  ps1: PS1_WALL_FINDER,
  empty: EMPTY_RECOGNISER,
};

export interface ImageScore {
  id: string;
  split: string;
  tags: string[];
  ok: boolean;
  error: string | null;
  runtime_ms: number | null;
  wall_iou: number;
  mask_precision: number;
  mask_recall: number;
  wall_precision: number;
  wall_recall: number;
  wall_f1: number;
  walls_labelled: number;
  walls_predicted: number;
  walls_matched: number;
  openings_labelled: number;
  openings_matched: number;
  scale_error_pct: number | null;
}

const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** Scores one prediction; a failed image (error or timeout) scores 0 everywhere. */
export function scoreImage(
  label: RecognitionLabel,
  split: string,
  prediction: RecognitionPrediction | null,
  runtimeMs: number | null,
  error: string | null = null,
): ImageScore {
  const empty: RecognitionPrediction = { walls: [], openings: [], mm_per_px: null };
  const pred = prediction ?? empty;
  const mask = wallMaskScores(label, pred, label.image);
  const m = wallMatch(label, pred);
  const o = openingRecall(label, pred);
  const failed = prediction === null;
  return {
    id: label.id,
    split,
    tags: label.tags,
    ok: !failed,
    error,
    runtime_ms: runtimeMs === null ? null : Math.round(runtimeMs * 10) / 10,
    wall_iou: failed ? 0 : r4(mask.iou),
    mask_precision: failed ? 0 : r4(mask.precision),
    mask_recall: failed ? 0 : r4(mask.recall),
    wall_precision: failed ? 0 : r4(m.precision),
    wall_recall: failed ? 0 : r4(m.recall),
    wall_f1: failed ? 0 : r4(m.f1),
    walls_labelled: m.labelled,
    walls_predicted: failed ? 0 : m.predicted,
    walls_matched: failed ? 0 : m.matched,
    openings_labelled: o.labelled,
    openings_matched: failed ? 0 : o.matched,
    scale_error_pct: failed ? null : scaleError(label, pred.mm_per_px),
  };
}

export interface GroupSummary {
  images: number;
  failures: number;
  wall_iou_mean: number;
  mask_recall_mean: number;
  mask_precision_mean: number;
  wall_precision_mean: number;
  wall_recall_mean: number;
  wall_f1_mean: number;
  /** Micro average: matched openings over labelled openings. */
  opening_recall: number | null;
  scale_error_pct_mean: number | null;
  runtime_ms_median: number | null;
  runtime_ms_max: number | null;
}

export function summarise(scores: ImageScore[]): GroupSummary {
  const n = scores.length;
  const mean = (f: (s: ImageScore) => number) =>
    n === 0 ? 0 : r4(scores.reduce((a, s) => a + f(s), 0) / n);
  const ol = scores.reduce((a, s) => a + s.openings_labelled, 0);
  const om = scores.reduce((a, s) => a + s.openings_matched, 0);
  const se = scores.map((s) => s.scale_error_pct).filter((v): v is number => v !== null);
  const rt = scores
    .map((s) => s.runtime_ms)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  return {
    images: n,
    failures: scores.filter((s) => !s.ok).length,
    wall_iou_mean: mean((s) => s.wall_iou),
    mask_recall_mean: mean((s) => s.mask_recall),
    mask_precision_mean: mean((s) => s.mask_precision),
    wall_precision_mean: mean((s) => s.wall_precision),
    wall_recall_mean: mean((s) => s.wall_recall),
    wall_f1_mean: mean((s) => s.wall_f1),
    opening_recall: ol === 0 ? null : r4(om / ol),
    scale_error_pct_mean: se.length ? r4(se.reduce((a, v) => a + v, 0) / se.length) : null,
    runtime_ms_median: rt.length ? rt[Math.floor((rt.length - 1) / 2)]! : null,
    runtime_ms_max: rt.length ? rt[rt.length - 1]! : null,
  };
}

export interface RecognitionReport {
  set: string;
  recogniser: string;
  description: string;
  run_date: string;
  machine: string;
  wall_match: { end_tol: string; angle_tol_deg: number };
  splits: Record<string, { all: GroupSummary; by_tag: Record<string, GroupSummary> }>;
  problems: { id: string; problem: string }[];
  images: ImageScore[];
}

export function buildReport(
  meta: Pick<RecognitionReport, 'set' | 'recogniser' | 'description' | 'run_date' | 'machine'>,
  scores: ImageScore[],
  problems: { id: string; problem: string }[],
): RecognitionReport {
  const splits: RecognitionReport['splits'] = {};
  for (const split of [...new Set(scores.map((s) => s.split))].sort()) {
    const inSplit = scores.filter((s) => s.split === split);
    const tags = [...new Set(inSplit.flatMap((s) => s.tags))].sort();
    splits[split] = {
      all: summarise(inSplit),
      by_tag: Object.fromEntries(
        tags.map((t) => [t, summarise(inSplit.filter((s) => s.tags.includes(t)))]),
      ),
    };
  }
  return {
    ...meta,
    wall_match: { end_tol: '2% of the longest image side', angle_tol_deg: 5 },
    splits,
    problems,
    images: scores,
  };
}

const f = (v: number | null, d = 3) => (v === null ? 'n/a' : v.toFixed(d));

export function recognitionMarkdown(r: RecognitionReport): string {
  const lines = [
    `# Recognition benchmark: ${r.recogniser} on ${r.set}`,
    '',
    `Run ${r.run_date} on ${r.machine}. ${r.description}.`,
    '',
    'Synthetic Tatva-drawn images only: these scores overstate real-world quality (no real plan is in recognition-v0). Wall match: ends within 2% of the longest side, angle within 5 degrees. Runtime is measured, single thread, in a worker.',
    '',
  ];
  for (const [split, s] of Object.entries(r.splits)) {
    lines.push(
      `## Split: ${split} (${s.all.images} images, ${s.all.failures} failures)`,
      '',
      '| Group | Images | Wall IoU | Mask recall | Wall precision | Wall recall | Wall F1 | Opening recall | Scale error % | Runtime median ms | Runtime max ms |',
      '|---|---|---|---|---|---|---|---|---|---|---|',
    );
    const row = (name: string, g: GroupSummary) =>
      `| ${name} | ${g.images} | ${f(g.wall_iou_mean)} | ${f(g.mask_recall_mean)} | ${f(g.wall_precision_mean)} | ${f(g.wall_recall_mean)} | ${f(g.wall_f1_mean)} | ${f(g.opening_recall)} | ${f(g.scale_error_pct_mean, 1)} | ${f(g.runtime_ms_median, 1)} | ${f(g.runtime_ms_max, 1)} |`;
    lines.push(row('all', s.all));
    for (const [tag, g] of Object.entries(s.by_tag)) lines.push(row(tag, g));
    lines.push('');
  }
  lines.push('## Problems', '');
  if (r.problems.length === 0) lines.push('None.');
  for (const p of r.problems) lines.push(`- ${p.id}: ${p.problem}`);
  lines.push('');
  return lines.join('\n');
}
