import sharp from 'sharp';
import { rawRgb, sameShape, type RawMask } from './mask';

/**
 * G-11 task 5 (D-ARD-10): the composite step. It runs after each concept and before the output is
 * stored: the provider's picture is brought to the base size, blended into the base only inside the
 * (feathered) mask, and every pixel outside the dilated mask is checked to be exactly the base's.
 * A provider that repaints the whole picture therefore changes only the masked region.
 *
 * Feathering softens the edge inward only: the feather weight is the mask blurred and then clamped
 * to zero wherever the stored mask is zero, so nothing outside the mask can change.
 */
export interface CompositeResult {
  png: Buffer;
  width: number;
  height: number;
  notes: string[];
  /** Pixels outside the dilated mask that differ from the base: must be 0. */
  outside_changed_px: number;
  /** Share of strong edges (Sobel) in the base that are still edges in the result, 0 to 1. */
  structure_overlap: number;
}

export class CompositeError extends Error {
  constructor(readonly reason: 'aspect' | 'outside_changed') {
    super(reason);
  }
}

/** Dilates a 0/255 mask by `r` pixels (square), for the outside check's margin. */
export function dilate(mask: RawMask, r: number): Uint8Array {
  if (r <= 0) return mask.data;
  const { width: w, height: h } = mask;
  const out = new Uint8Array(mask.data.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (mask.data[y * w + x] === 0) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) out[yy * w + xx] = 255;
        }
      }
    }
  return out;
}

/** Feather weights 0 to 1, inside the mask only. */
async function featherWeights(mask: RawMask, featherPx: number): Promise<Float32Array> {
  const n = mask.data.length;
  const w = new Float32Array(n);
  if (featherPx <= 0) {
    for (let i = 0; i < n; i++) w[i] = mask.data[i]! >= 128 ? 1 : 0;
    return w;
  }
  const blurred = await sharp(Buffer.from(mask.data), {
    raw: { width: mask.width, height: mask.height, channels: 1 },
  })
    .blur(Math.max(0.3, featherPx / 2))
    .extractChannel(0)
    .raw()
    .toBuffer();
  for (let i = 0; i < n; i++) w[i] = mask.data[i]! >= 128 ? Math.min(1, blurred[i]! / 255) : 0;
  return w;
}

function sobelEdges(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++)
    grey[i] = 0.299 * rgb[i * 3]! + 0.587 * rgb[i * 3 + 1]! + 0.114 * rgb[i * 3 + 2]!;
  const edges = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const p = (dx: number, dy: number) => grey[(y + dy) * width + (x + dx)]!;
      const gx = -p(-1, -1) - 2 * p(-1, 0) - p(-1, 1) + p(1, -1) + 2 * p(1, 0) + p(1, 1);
      const gy = -p(-1, -1) - 2 * p(0, -1) - p(1, -1) + p(-1, 1) + 2 * p(0, 1) + p(1, 1);
      if (Math.hypot(gx, gy) > 128) edges[y * width + x] = 1;
    }
  return edges;
}

/** Share of the base's strong edges that are edges in the result too (no threshold is set on it yet). */
export function structureOverlap(
  base: Uint8Array,
  result: Uint8Array,
  width: number,
  height: number,
): number {
  const a = sobelEdges(base, width, height);
  const b = sobelEdges(result, width, height);
  let edges = 0;
  let kept = 0;
  for (let i = 0; i < a.length; i++)
    if (a[i]) {
      edges += 1;
      if (b[i]) kept += 1;
    }
  return edges === 0 ? 1 : Math.round((kept / edges) * 1000) / 1000;
}

/**
 * Blends `output` into `base` inside `mask`. `base` is the raw RGB of the base master at its size;
 * `mask` matches it. `aspectTolerance` bounds how far the output's aspect may be from the base's.
 */
export async function compositeOutput(input: {
  base: { data: Uint8Array; width: number; height: number };
  output: Uint8Array;
  mask: RawMask;
  featherPx: number;
  aspectTolerance: number;
  /** Margin (pixels) around the mask that the outside check ignores; at least the feather. */
  marginPx?: number;
}): Promise<CompositeResult> {
  const { base, mask } = input;
  const notes: string[] = [];
  const meta = await sharp(input.output).metadata();
  const ow = meta.width ?? 0;
  const oh = meta.height ?? 0;
  if (!ow || !oh || !sameShape({ width: ow, height: oh }, base, input.aspectTolerance))
    throw new CompositeError('aspect');
  if (ow !== base.width || oh !== base.height)
    notes.push(`output_resized:${base.width}x${base.height}`);
  const out = await rawRgb(input.output, { width: base.width, height: base.height });
  const weights = await featherWeights(mask, input.featherPx);
  const n = base.width * base.height;
  const blended = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = weights[i]!;
    for (let c = 0; c < 3; c++) {
      const k = i * 3 + c;
      blended[k] =
        a === 0
          ? base.data[k]!
          : a === 1
            ? out.data[k]!
            : Math.round(base.data[k]! * (1 - a) + out.data[k]! * a);
    }
  }
  const outsideMask = dilate(mask, Math.max(input.marginPx ?? 0, Math.ceil(input.featherPx)));
  let outside = 0;
  for (let i = 0; i < n; i++) {
    if (outsideMask[i]) continue;
    if (
      blended[i * 3] !== base.data[i * 3] ||
      blended[i * 3 + 1] !== base.data[i * 3 + 1] ||
      blended[i * 3 + 2] !== base.data[i * 3 + 2]
    )
      outside += 1;
  }
  if (outside !== 0) throw new CompositeError('outside_changed');
  const png = await sharp(Buffer.from(blended), {
    raw: { width: base.width, height: base.height, channels: 3 },
  })
    .png()
    .toBuffer();
  return {
    png,
    width: base.width,
    height: base.height,
    notes,
    outside_changed_px: outside,
    structure_overlap: structureOverlap(base.data, blended, base.width, base.height),
  };
}
