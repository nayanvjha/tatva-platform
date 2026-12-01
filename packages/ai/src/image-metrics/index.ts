import type { FailureCode, MetricValue, QualityMetrics } from '@tatva/contracts';
import { edgeDrift, erode } from './edge';
import { aspectDiff } from './framing';
import { orientationDrift } from './orientation';
import { phashDistance } from './phash';
import { centreCrop, type GreyRaster, type RegionMask } from './raster';

export * from './edge';
export * from './framing';
export * from './line-alignment';
export * from './orientation';
export * from './outside-mask';
export * from './phash';
export * from './raster';
export * from './segment-iou';
export * from './synthetic';

export interface QualityInputs {
  /** Both at the same working size (`METRIC_WORK_WIDTH` wide, the input's aspect). */
  input: GreyRaster;
  output: GreyRaster;
  /** Stored pixel sizes, for the aspect metric. */
  inputSize: { width: number; height: number };
  outputSize: { width: number; height: number };
  inputPhash: bigint | null;
  outputPhash: bigint | null;
  /** The edit region (1 = edited) at the working size; the protected drift is measured outside it. */
  editRegion?: RegionMask | null;
  outsideMask?: QualityMetrics['outside_mask'];
  segmentIou?: Record<string, MetricValue> | null;
}

/** The free code metrics of one output (ARD 12 E "Metrics"); pure, no thresholds. */
export function qualityMetrics(q: QualityInputs): QualityMetrics {
  const keep = q.editRegion
    ? {
        width: q.editRegion.width,
        height: q.editRegion.height,
        data: q.editRegion.data.map((v) => (v ? 0 : 1)),
      }
    : null;
  return {
    edge_drift: edgeDrift(q.input, q.output),
    edge_drift_centre: edgeDrift(centreCrop(q.input), centreCrop(q.output)),
    edge_drift_protected: keep ? edgeDrift(q.input, q.output, erode(keep)) : null,
    orientation_drift: orientationDrift(q.input, q.output),
    aspect_diff: aspectDiff(q.inputSize, q.outputSize),
    // Without both hashes there is no comparison: -1 means "not computed" (never a distance).
    phash_distance:
      q.inputPhash !== null && q.outputPhash !== null
        ? phashDistance(q.inputPhash, q.outputPhash)
        : { value: -1, method_version: 'phash_v1' },
    segment_iou: q.segmentIou ?? null,
    outside_mask: q.outsideMask ?? null,
  };
}

/** The method versions present in a metrics block (for `checks.quality.method_versions`). */
export function methodVersions(m: QualityMetrics): string[] {
  const v = new Set<string>();
  for (const x of [m.edge_drift, m.orientation_drift, m.aspect_diff, m.phash_distance])
    v.add(x.method_version);
  for (const x of Object.values(m.segment_iou ?? {})) v.add(x.method_version);
  return [...v].sort();
}

/**
 * Failure codes that are facts from the metrics, never threshold calls: a provider that changed
 * any pixel outside the mask leaked (`mask_leak`), as prompt 12 states.
 */
export function factFailures(m: QualityMetrics): FailureCode[] {
  return m.outside_mask && m.outside_mask.provider_changed_ratio > 0 ? ['mask_leak'] : [];
}
