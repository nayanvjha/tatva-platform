import type { MetricValue } from '@tatva/contracts';
import { round, sobel } from './edge';
import { sameSize, type GreyRaster } from './raster';

/**
 * ARD 12 `orient_v1`: line orientation drift, a PROXY for a camera or perspective change. The
 * gradient orientation (undirected, 0 to 180 degrees) in 36 bins of 5 degrees, weighted by the
 * gradient magnitude and normalised to sum 1; drift = half the L1 distance of the two histograms
 * (0 the same line directions, 1 none shared). A mirrored room scores high. Lower is closer.
 */
export const ORIENT_METHOD = 'orient_v1';
export const ORIENT_BINS = 36;

export function orientationHistogram(r: GreyRaster, bins = ORIENT_BINS): Float64Array {
  const { gx, gy, mag } = sobel(r);
  const hist = new Float64Array(bins);
  let total = 0;
  for (let p = 0; p < mag.length; p++) {
    const m = mag[p]!;
    if (m <= 0) continue;
    let angle = Math.atan2(gy[p]!, gx[p]!);
    if (angle < 0) angle += Math.PI;
    if (angle >= Math.PI) angle -= Math.PI;
    const bin = Math.min(bins - 1, Math.floor((angle / Math.PI) * bins));
    hist[bin] = hist[bin]! + m;
    total += m;
  }
  if (total > 0) for (let i = 0; i < bins; i++) hist[i] = hist[i]! / total;
  return hist;
}

export function orientationDrift(input: GreyRaster, output: GreyRaster): MetricValue {
  sameSize(input, output);
  const a = orientationHistogram(input);
  const b = orientationHistogram(output);
  const sumA = a.reduce((s, v) => s + v, 0);
  const sumB = b.reduce((s, v) => s + v, 0);
  // Two flat pictures share "no lines"; one flat and one with lines share nothing.
  if (sumA === 0 && sumB === 0) return { value: 0, method_version: ORIENT_METHOD };
  if (sumA === 0 || sumB === 0) return { value: 1, method_version: ORIENT_METHOD };
  let l1 = 0;
  for (let i = 0; i < a.length; i++) l1 += Math.abs(a[i]! - b[i]!);
  return { value: round(l1 / 2), method_version: ORIENT_METHOD };
}
