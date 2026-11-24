import type { OutsideMaskChecks } from '@tatva/contracts';
import sharp from 'sharp';
import { maskBits } from './mask-raster';

/**
 * ARD 09 (J-44, prompt 09 H.2 and H.3, D-ARD-10): put back every pixel outside the mask.
 *
 * Inputs: base master B, provider output G, the canonical mask at display size. G is refused
 * (`aspect_mismatch`) when its aspect differs from B's by more than one pixel of rounding on the
 * short edge, otherwise resized to B's size. The mask is scaled to B's size nearest neighbour (hard
 * M, 0 or 1). Feather inward only: `A = blur(erode(M, f), f) * M` with `f` the feather in master
 * pixels, so `A = 0` wherever `M = 0`. `O = B * (1 - A) + G * A` on raw RGB, written as lossless
 * PNG. Outside the mask O is byte-identical to the decoded B; `final_changed_pixels` proves it.
 */

export class CompositeError extends Error {
  constructor(readonly reason: 'aspect_mismatch' | 'outside_changed') {
    super(reason);
  }
}

export interface CompositeInput {
  base: Buffer;
  output: Buffer;
  /** The canonical mask (single channel PNG, display size). */
  mask: Buffer;
  /** `ai.workspace.edit_feather_px` at display size. */
  featherPx: number;
  /** The display width the feather is measured in (scaled by master width over display width). */
  displayWidth: number;
  adapterMaskMode: OutsideMaskChecks['adapter_mask_mode'];
}

export interface CompositeResult {
  png: Buffer;
  width: number;
  height: number;
  checks: OutsideMaskChecks;
}

/** Raw 3-channel RGB of an encoded picture (alpha dropped, grey made RGB). */
export async function rgbOf(
  bytes: Buffer,
  size?: { width: number; height: number },
): Promise<{ data: Buffer; width: number; height: number }> {
  let img = sharp(bytes).removeAlpha().toColourspace('srgb');
  if (size) img = img.resize(size.width, size.height, { fit: 'fill' });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`expected 3 channels, got ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

/** Whether G's aspect matches B's within the rounding of one pixel on the short edge. */
export function aspectMatches(bw: number, bh: number, gw: number, gh: number): boolean {
  if (bw >= bh) return Math.abs(gh - (gw * bh) / bw) <= 1;
  return Math.abs(gw - (gh * bw) / bh) <= 1;
}

/** Separable square min filter (erosion) of radius r on 0/1 bits. */
export function erode(bits: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return bits.slice();
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  // Rows: a pixel stays 1 only when every pixel within r on its row is 1 (edges count as 0).
  for (let y = 0; y < h; y++) {
    let zeros = 0;
    const row = y * w;
    const at = (x: number) => (x < 0 || x >= w ? 0 : bits[row + x]!);
    for (let x = -r; x <= r; x++) if (!at(x)) zeros++;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = zeros === 0 ? 1 : 0;
      if (!at(x - r)) zeros--;
      if (!at(x + r + 1)) zeros++;
    }
  }
  for (let x = 0; x < w; x++) {
    let zeros = 0;
    const at = (y: number) => (y < 0 || y >= h ? 0 : tmp[y * w + x]!);
    for (let y = -r; y <= r; y++) if (!at(y)) zeros++;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = zeros === 0 ? 1 : 0;
      if (!at(y - r)) zeros--;
      if (!at(y + r + 1)) zeros++;
    }
  }
  return out;
}

/**
 * Separable box blur of radius r on 0/1 bits, as integer fractions: returns the window sum and the
 * window size, so a pixel whose whole window is 1 is exactly 1 (inside the core O equals G).
 */
export function boxBlur(bits: Uint8Array, w: number, h: number, r: number): Float64Array {
  const out = new Float64Array(w * h);
  if (r <= 0) {
    for (let i = 0; i < w * h; i++) out[i] = bits[i]!;
    return out;
  }
  const tmp = new Float64Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const at = (x: number) => (x < 0 || x >= w ? 0 : bits[row + x]!);
    let s = 0;
    for (let x = -r; x <= r; x++) s += at(x);
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s;
      s += at(x + r + 1) - at(x - r);
    }
  }
  for (let x = 0; x < w; x++) {
    const at = (y: number) => (y < 0 || y >= h ? 0 : tmp[y * w + x]!);
    let s = 0;
    for (let y = -r; y <= r; y++) s += at(y);
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (n * n);
      s += at(y + r + 1) - at(y - r);
    }
  }
  return out;
}

/** The feather in master pixels (`ai.workspace.edit_feather_px` scaled by master over display width). */
export function featherForMaster(featherPx: number, masterWidth: number, displayWidth: number) {
  return Math.max(0, Math.round((featherPx * masterWidth) / Math.max(1, displayWidth)));
}

export async function compositeEdit(input: CompositeInput): Promise<CompositeResult> {
  const b = await rgbOf(input.base);
  const gMeta = await sharp(input.output).metadata();
  if (
    !gMeta.width ||
    !gMeta.height ||
    !aspectMatches(b.width, b.height, gMeta.width, gMeta.height)
  ) {
    throw new CompositeError('aspect_mismatch');
  }
  const { width: W, height: H } = b;
  const g = await rgbOf(input.output, { width: W, height: H });
  const m = await maskBits(input.mask, W, H);
  const f = featherForMaster(input.featherPx, W, input.displayWidth);
  const blurred = boxBlur(erode(m, W, H, f), W, H, f);

  const out = Buffer.alloc(W * H * 3);
  let outside = 0;
  let inside = 0;
  let madSum = 0;
  let providerChanged = 0;
  let finalChanged = 0;
  for (let p = 0; p < W * H; p++) {
    const o = p * 3;
    if (!m[p]) {
      outside++;
      let diff = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(g.data[o + c]! - b.data[o + c]!);
        madSum += d;
        diff += d;
        out[o + c] = b.data[o + c]!;
      }
      if (diff > 0) providerChanged++;
      continue;
    }
    inside++;
    const a = blurred[p]!;
    for (let c = 0; c < 3; c++) {
      out[o + c] =
        a >= 1
          ? g.data[o + c]!
          : a <= 0
            ? b.data[o + c]!
            : Math.round(b.data[o + c]! * (1 - a) + g.data[o + c]! * a);
    }
  }
  const png = await sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  // The check runs on the encoded result decoded again, so the stored bytes are what is proved.
  const back = await rgbOf(png);
  for (let p = 0; p < W * H; p++) {
    if (m[p]) continue;
    const o = p * 3;
    if (
      back.data[o] !== b.data[o] ||
      back.data[o + 1] !== b.data[o + 1] ||
      back.data[o + 2] !== b.data[o + 2]
    )
      finalChanged++;
  }
  const checks: OutsideMaskChecks = {
    provider_mad: outside ? Math.round((madSum / (outside * 3)) * 1000) / 1000 : 0,
    provider_changed_ratio: outside ? Math.round((providerChanged / outside) * 1e6) / 1e6 : 0,
    final_changed_pixels: finalChanged,
    mask_coverage: Math.round((inside / (W * H)) * 1e6) / 1e6,
    feather_px: f,
    adapter_mask_mode: input.adapterMaskMode,
  };
  if (finalChanged > 0) throw Object.assign(new CompositeError('outside_changed'), { checks });
  return { png, width: W, height: H, checks };
}
