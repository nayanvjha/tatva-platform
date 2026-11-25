import type { MetricValue } from '@tatva/contracts';
import { round } from './edge';

/**
 * ARD 12 `frame_v1`: aspect difference |aspect_out / aspect_in - 1| from the stored sizes (0 means
 * the same shape; a 1:1 crop of a 4:3 photo gives 0.25). Re-framing inside the same shape shows as
 * a gap between the centre-crop and full-frame edge drift (both in `QualityMetrics`).
 */
export const FRAME_METHOD = 'frame_v1';

export function aspectDiff(
  input: { width: number; height: number },
  output: { width: number; height: number },
): MetricValue {
  const a = input.width / input.height;
  const b = output.width / output.height;
  return { value: round(Math.abs(b / a - 1)), method_version: FRAME_METHOD };
}
