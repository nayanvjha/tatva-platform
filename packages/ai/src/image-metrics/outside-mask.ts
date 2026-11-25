import { round } from './edge';
import { sameSize, type RegionMask, type RgbRaster } from './raster';

/**
 * ARD 12: outside-mask change of a provider edit, by the 09 definitions (`OutsideMaskChecks`):
 * `provider_mad` the mean absolute RGB difference where the mask is 0, `provider_changed_ratio` the
 * share of those pixels that differ at all. Used by the eval harness, which has no J-44 composite;
 * live edits carry 09's own values in `checks.outside_mask` and J-43 copies those.
 * `final_changed_pixels` is what is left after Tatva composites the outside back (0 by design).
 */
export function outsideMaskChange(
  base: RgbRaster,
  output: RgbRaster,
  editRegion: RegionMask,
  final?: RgbRaster,
): { provider_mad: number; provider_changed_ratio: number; final_changed_pixels: number } {
  sameSize(base, output);
  sameSize(base, editRegion);
  let sum = 0;
  let changed = 0;
  let outside = 0;
  let finalChanged = 0;
  for (let p = 0; p < editRegion.data.length; p++) {
    if (editRegion.data[p]) continue;
    outside++;
    const o = p * 3;
    const d =
      Math.abs(base.data[o]! - output.data[o]!) +
      Math.abs(base.data[o + 1]! - output.data[o + 1]!) +
      Math.abs(base.data[o + 2]! - output.data[o + 2]!);
    sum += d / 3;
    if (d > 0) changed++;
    if (
      final &&
      (final.data[o] !== base.data[o] ||
        final.data[o + 1] !== base.data[o + 1] ||
        final.data[o + 2] !== base.data[o + 2])
    )
      finalChanged++;
  }
  return {
    provider_mad: outside ? round(sum / outside, 3) : 0,
    provider_changed_ratio: outside ? round(changed / outside) : 0,
    final_changed_pixels: finalChanged,
  };
}

/** Tatva's composite for the harness: the edit region from the output, the rest from the base. */
export function compositeOutside(
  base: RgbRaster,
  output: RgbRaster,
  editRegion: RegionMask,
): RgbRaster {
  sameSize(base, output);
  const data = Uint8Array.from(base.data);
  for (let p = 0; p < editRegion.data.length; p++)
    if (editRegion.data[p]) data.set(output.data.subarray(p * 3, p * 3 + 3), p * 3);
  return { width: base.width, height: base.height, data };
}
