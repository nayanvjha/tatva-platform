import type { MetricValue } from '@tatva/contracts';
import { sameSize, type GreyRaster, type RegionMask } from './raster';

/**
 * ARD 12 `edge_v1`: edge-map drift. Sobel gradient magnitude, an edge where the magnitude passes
 * the image's own 85th percentile (and at least 16, so a flat picture has no edges), dilated by one
 * pixel; drift = 1 minus the IoU of the two edge maps. 0 means the same edges, 1 means none shared.
 * Lower is closer to the input. Pure code; the caller resizes both images to the same size.
 */
export const EDGE_METHOD = 'edge_v1';
export const EDGE_PERCENTILE = 0.85;
export const EDGE_MIN_MAGNITUDE = 16;
export const EDGE_DILATE_PX = 1;

export interface Gradients {
  gx: Float32Array;
  gy: Float32Array;
  mag: Float32Array;
}

/** 3x3 Sobel with edge replication. */
export function sobel(r: GreyRaster): Gradients {
  const { width: w, height: h, data } = r;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const at = (x: number, y: number) =>
    data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = at(x - 1, y - 1);
      const tc = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const ml = at(x - 1, y);
      const mr = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const bc = at(x, y + 1);
      const br = at(x + 1, y + 1);
      const sx = tr + 2 * mr + br - tl - 2 * ml - bl;
      const sy = bl + 2 * bc + br - tl - 2 * tc - tr;
      const p = y * w + x;
      gx[p] = sx;
      gy[p] = sy;
      mag[p] = Math.hypot(sx, sy);
    }
  }
  return { gx, gy, mag };
}

function percentile(values: Float32Array, q: number): number {
  const sorted = Float32Array.from(values).sort();
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

export function dilate(map: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return map;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!map[y * w + x]) continue;
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy >= 0 && yy < h && xx >= 0 && xx < w) out[yy * w + xx] = 1;
        }
    }
  return out;
}

/** The binary (0 or 1) dilated edge map of a raster. */
export function edgeMap(r: GreyRaster): Uint8Array {
  const { mag } = sobel(r);
  const threshold = Math.max(EDGE_MIN_MAGNITUDE, percentile(mag, EDGE_PERCENTILE));
  const map = new Uint8Array(mag.length);
  for (let p = 0; p < mag.length; p++) map[p] = mag[p]! > threshold ? 1 : 0;
  return dilate(map, r.width, r.height, EDGE_DILATE_PX);
}

/**
 * Shrinks a region by `radius` pixels, so the protected drift of an edit does not count the
 * Sobel window, the dilation and the resize blur that reach across the mask edge (3 px at work size).
 */
export function erode(region: RegionMask, radius = PROTECTED_ERODE_PX): RegionMask {
  const inverse = region.data.map((v) => (v ? 0 : 1));
  const grown = dilate(inverse, region.width, region.height, radius);
  return { width: region.width, height: region.height, data: grown.map((v) => (v ? 0 : 1)) };
}

export const PROTECTED_ERODE_PX = 3;

/** 1 minus IoU of two binary maps, counted where `region` is 1 (everywhere without one). */
export function mapDrift(a: Uint8Array, b: Uint8Array, region?: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let p = 0; p < a.length; p++) {
    if (region && !region[p]) continue;
    const x = a[p]!;
    const y = b[p]!;
    if (x && y) inter++;
    if (x || y) union++;
  }
  return union === 0 ? 0 : 1 - inter / union;
}

/** Edge-map drift between two rasters of the same size, optionally inside a region only. */
export function edgeDrift(input: GreyRaster, output: GreyRaster, region?: RegionMask): MetricValue {
  sameSize(input, output);
  if (region) sameSize(input, region);
  const value = mapDrift(edgeMap(input), edgeMap(output), region?.data);
  return { value: round(value), method_version: EDGE_METHOD };
}

export const round = (v: number, digits = 4) => Math.round(v * 10 ** digits) / 10 ** digits;
