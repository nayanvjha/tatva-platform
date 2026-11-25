/**
 * ARD 12: the image metrics work on decoded rasters, so `packages/ai` keeps no native image
 * library (decision register, 25 Nov 2026). The worker (J-43) and the eval harness decode and
 * resize with sharp, then pass rasters of the same size here.
 */

/** 8-bit luminance, row-major. */
export interface GreyRaster {
  width: number;
  height: number;
  data: Uint8Array;
}

/** 8-bit RGB, row-major. */
export interface RgbRaster {
  width: number;
  height: number;
  data: Uint8Array;
}

/** 1 marks a pixel inside the region, 0 outside. Same width and height as the rasters. */
export interface RegionMask {
  width: number;
  height: number;
  data: Uint8Array;
}

/** The width both images are resized to before the edge and orientation metrics (method v1). */
export const METRIC_WORK_WIDTH = 256;

export function sameSize(
  a: { width: number; height: number },
  b: { width: number; height: number },
) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('raster_size_mismatch');
}

/** ITU-R BT.601 luma of an RGB raster. */
export function rgbToGrey(r: RgbRaster): GreyRaster {
  const n = r.width * r.height;
  const data = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const o = p * 3;
    data[p] = Math.round(0.299 * r.data[o]! + 0.587 * r.data[o + 1]! + 0.114 * r.data[o + 2]!);
  }
  return { width: r.width, height: r.height, data };
}

/** An RGBA buffer (for example from `decodePng`) as RGB. */
export function rgbaToRgb(width: number, height: number, rgba: Uint8Array): RgbRaster {
  const data = new Uint8Array(width * height * 3);
  for (let p = 0; p < width * height; p++) data.set(rgba.subarray(p * 4, p * 4 + 3), p * 3);
  return { width, height, data };
}

/** The centre crop keeping `frac` of each side (0.6 keeps the middle 60 percent). */
export function centreCrop(r: GreyRaster, frac = 0.6): GreyRaster {
  const w = Math.max(1, Math.round(r.width * frac));
  const h = Math.max(1, Math.round(r.height * frac));
  const x0 = Math.floor((r.width - w) / 2);
  const y0 = Math.floor((r.height - h) / 2);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    data.set(r.data.subarray((y0 + y) * r.width + x0, (y0 + y) * r.width + x0 + w), y * w);
  return { width: w, height: h, data };
}

/** Nearest-neighbour resize of a region mask (masks are binary, so no blending). */
export function resizeMask(m: RegionMask, width: number, height: number): RegionMask {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(m.height - 1, Math.floor((y * m.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(m.width - 1, Math.floor((x * m.width) / width));
      data[y * width + x] = m.data[sy * m.width + sx] ? 1 : 0;
    }
  }
  return { width, height, data };
}
