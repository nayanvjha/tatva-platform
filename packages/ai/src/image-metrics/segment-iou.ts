import type { FailureCode, MetricValue } from '@tatva/contracts';
import { round } from './edge';
import { sameSize, type RegionMask } from './raster';

/**
 * ARD 12 `seg_v1`: per class IoU of `room_segment` masks on the input and the output (wall,
 * window, door, floor, ceiling). Runs only with a segmenter that never trains on inputs, its key
 * and `ai_workspace_segmentation` on; staging has none on 25 Nov 2026 (fal trains on inputs).
 * Higher is closer. A class seen in the input and missing in the output is a candidate failure (no IoU
 * threshold exists until a baseline and a dated decision).
 */
export const SEG_METHOD = 'seg_v1';
export const SEG_CLASSES = ['wall', 'window', 'door', 'floor', 'ceiling'] as const;

export function maskIou(a: RegionMask, b: RegionMask): number {
  sameSize(a, b);
  let inter = 0;
  let union = 0;
  for (let p = 0; p < a.data.length; p++) {
    const x = a.data[p]! > 0;
    const y = b.data[p]! > 0;
    if (x && y) inter++;
    if (x || y) union++;
  }
  return union === 0 ? 1 : inter / union;
}

export interface SegmentComparison {
  iou: Record<string, MetricValue>;
  /** Candidates only (`missing_window`, `changed_door`), for the judge or a human to confirm. */
  candidates: FailureCode[];
}

/** Compares per class masks; a class absent from the input is skipped. */
export function compareSegments(
  input: Partial<Record<string, RegionMask>>,
  output: Partial<Record<string, RegionMask>>,
): SegmentComparison {
  const iou: Record<string, MetricValue> = {};
  const candidates = new Set<FailureCode>();
  for (const cls of SEG_CLASSES) {
    const a = input[cls];
    if (!a || !a.data.some((v) => v > 0)) continue;
    const b = output[cls];
    const value = b ? maskIou(a, b) : 0;
    iou[cls] = { value: round(value), method_version: SEG_METHOD };
    const missing = !b || !b.data.some((v) => v > 0);
    if (cls === 'window' && missing) candidates.add('missing_window');
    if (cls === 'door' && missing) candidates.add('changed_door');
  }
  return { iou, candidates: [...candidates] };
}
