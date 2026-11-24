import {
  HIT_GRID_COLS,
  encodeHitGrid,
  hitGridRows,
  selectionToSvg,
  type HitGrid,
  type MaskBounds,
  type MaskSelection,
  type SegmentLookup,
} from '@tatva/contracts';
import sharp from 'sharp';

/**
 * ARD 09 (prompt 09 H.1): the canonical mask. A single-channel 8-bit PNG exactly at the base
 * display's size, white 255 = edit, black 0 = keep, nothing else after thresholding. Masks from
 * vectors (`selectionToSvg` rendered by sharp), uploads and segments all end in this format.
 */

export class MaskError extends Error {
  constructor(readonly rule: 'mask_empty' | 'mask_size_mismatch' | 'out_of_range') {
    super(rule);
  }
}

export interface CanonicalMask {
  png: Buffer;
  width: number;
  height: number;
  /** Share of pixels at 255. */
  coverage: number;
}

/** One channel, thresholded at 128 to exactly 0 or 255. */
async function toCanonical(
  img: sharp.Sharp,
  width: number,
  height: number,
): Promise<CanonicalMask> {
  const { data, info } = await img
    .removeAlpha()
    .toColourspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height) throw new MaskError('mask_size_mismatch');
  const out = Buffer.alloc(width * height);
  const ch = info.channels;
  let on = 0;
  for (let p = 0; p < width * height; p++) {
    const v = data[p * ch]! >= 128 ? 255 : 0;
    out[p] = v;
    if (v) on += 1;
  }
  const png = await sharp(out, { raw: { width, height, channels: 1 } })
    .toColourspace('b-w')
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { png, width, height, coverage: on / (width * height) };
}

/** The selection's vectors rendered at the display size (segment parts from `lookup.href`). */
export async function rasterSelection(
  selection: MaskSelection,
  width: number,
  height: number,
  lookup: SegmentLookup = {},
): Promise<CanonicalMask> {
  const pts = (s: MaskSelection): number[] =>
    s.kind === 'composite'
      ? s.parts.flatMap((p) => pts(p))
      : s.kind === 'brush'
        ? s.strokes.flatMap((k) => k.points.flat())
        : s.kind === 'lasso'
          ? s.points.flat()
          : s.kind === 'box'
            ? [s.x, s.y, s.w, s.h, s.x + s.w, s.y + s.h]
            : [];
  if (pts(selection).some((v) => !(v >= 0 && v <= 1))) throw new MaskError('out_of_range');
  const svg = selectionToSvg(selection, width, height, lookup);
  // Rendered with flattening onto black so a transparent edge never reads as paint.
  return toCanonical(sharp(Buffer.from(svg)).flatten({ background: '#000000' }), width, height);
}

/**
 * An uploaded or stored mask (PNG, or the JPEG original J-12 makes of an upload) brought to the canonical format. It must already be exactly the
 * display's size (`mask_size_mismatch` otherwise); colour or alpha masks are converted to grey.
 */
export async function canonicalFromPng(
  bytes: Buffer,
  width: number,
  height: number,
): Promise<CanonicalMask> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new MaskError('mask_size_mismatch');
  }
  // J-12 re-encodes an upload as a JPEG original; thresholding at 128 brings it back to 0 or 255.
  if (
    !['png', 'jpeg', 'webp'].includes(String(meta.format)) ||
    meta.width !== width ||
    meta.height !== height
  ) {
    throw new MaskError('mask_size_mismatch');
  }
  return toCanonical(sharp(bytes).flatten({ background: '#000000' }), width, height);
}

/** The canonical mask at another size, nearest neighbour (so it stays 0 or 255), as raw 0/1. */
export async function maskBits(png: Buffer, width: number, height: number): Promise<Uint8Array> {
  const { data, info } = await sharp(png)
    .removeAlpha()
    .toColourspace('b-w')
    .resize(width, height, { fit: 'fill', kernel: 'nearest' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bits = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) bits[p] = data[p * info.channels]! >= 128 ? 1 : 0;
  return bits;
}

/**
 * The port mask (03B, R-07): an RGBA PNG at the master's size, alpha 0 where the canonical mask is
 * white (edit) and alpha 255 where it is black (keep). Adapters never convert masks themselves.
 */
export async function toPortMask(png: Buffer, width: number, height: number): Promise<Buffer> {
  const bits = await maskBits(png, width, height);
  const rgba = Buffer.alloc(width * height * 4);
  for (let p = 0; p < width * height; p++) rgba[p * 4 + 3] = bits[p] ? 0 : 255;
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

/** Normalised bounds of the white pixels, or null for an empty mask. */
export function bitsBounds(bits: Uint8Array, width: number, height: number): MaskBounds | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!bits[y * width + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x0: x0 / width, y0: y0 / height, x1: (x1 + 1) / width, y1: (y1 + 1) / height };
}

/** The 96-column hit grid of a mask: a cell is on when any pixel under it is white. */
export async function hitGridOf(png: Buffer, width: number, height: number): Promise<HitGrid> {
  const bits = await maskBits(png, width, height);
  const cols = HIT_GRID_COLS;
  const rows = hitGridRows(width / height, cols);
  const cells = new Uint8Array(cols * rows);
  for (let y = 0; y < height; y++) {
    const r = Math.min(rows - 1, Math.floor((y * rows) / height));
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x])
        cells[r * cols + Math.min(cols - 1, Math.floor((x * cols) / width))] = 1;
    }
  }
  return encodeHitGrid(cells, cols, rows);
}
