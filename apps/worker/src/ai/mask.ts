import sharp from 'sharp';

/**
 * G-11 task 4 (10_IMAGE_ENGINE section 4): the stored mask and the port mask.
 *
 * Stored (`ai_mask`, P09): single channel, white 255 = change, black 0 = keep. The port (R-07,
 * `ImageEditRequest.mask`): RGBA PNG the size of the first image, alpha 0 = change, alpha 255 = keep,
 * RGB from the base picture. `packages/ai` has no image library, so the worker converts here and
 * adapters never do.
 */
export interface RawMask {
  /** One byte per pixel, 0 or 255, row major. */
  data: Uint8Array;
  width: number;
  height: number;
}

export interface MaskStats {
  changed: number;
  total: number;
}

export function maskStats(mask: RawMask): MaskStats {
  let changed = 0;
  for (const v of mask.data) if (v >= 128) changed += 1;
  return { changed, total: mask.data.length };
}

/** Empty (nothing to change) or full (everything) masks are refused before any call. */
export function maskProblem(mask: RawMask): 'MASK_EMPTY' | 'MASK_FULL' | null {
  const { changed, total } = maskStats(mask);
  if (changed === 0) return 'MASK_EMPTY';
  if (changed === total) return 'MASK_FULL';
  return null;
}

/** Decodes a PNG (any channels) to a 0/255 single-channel mask (threshold at the midpoint). */
export async function decodeMask(bytes: Uint8Array): Promise<RawMask> {
  const { data, info } = await sharp(bytes, { failOn: 'error' })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * info.channels]! >= 128 ? 255 : 0;
  return { data: out, width: info.width, height: info.height };
}

/** Two shapes match when their aspect differs by at most `tolerance` (a share of the base aspect). */
export function sameShape(
  a: { width: number; height: number },
  b: { width: number; height: number },
  tolerance = 0.01,
): boolean {
  const ra = a.width / a.height;
  const rb = b.width / b.height;
  return Math.abs(ra - rb) / rb <= tolerance;
}

/**
 * Scales a mask to the base size with nearest neighbour (so it stays 0/255). Returns the note
 * `mask_scaled` when it had to; throws `MASK_SIZE` when the shapes differ.
 */
export async function fitMask(
  mask: RawMask,
  width: number,
  height: number,
): Promise<{ mask: RawMask; notes: string[] }> {
  if (mask.width === width && mask.height === height) return { mask, notes: [] };
  if (!sameShape(mask, { width, height })) throw new MaskError('MASK_SIZE');
  const data = await sharp(Buffer.from(mask.data), {
    raw: { width: mask.width, height: mask.height, channels: 1 },
  })
    .resize(width, height, { kernel: 'nearest', fit: 'fill' })
    .raw()
    .toBuffer();
  return { mask: { data: new Uint8Array(data), width, height }, notes: ['mask_scaled'] };
}

export class MaskError extends Error {
  constructor(readonly code: 'MASK_EMPTY' | 'MASK_FULL' | 'MASK_SIZE') {
    super(code);
  }
}

/**
 * The port mask: RGBA PNG, RGB from the base picture, alpha = 255 minus the stored value (so the
 * region to change is transparent). `baseRgb` is 3 channels at the mask size.
 */
export async function portMaskPng(baseRgb: Uint8Array, mask: RawMask): Promise<Buffer> {
  const n = mask.width * mask.height;
  const rgba = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    rgba[i * 4] = baseRgb[i * 3]!;
    rgba[i * 4 + 1] = baseRgb[i * 3 + 1]!;
    rgba[i * 4 + 2] = baseRgb[i * 3 + 2]!;
    rgba[i * 4 + 3] = 255 - mask.data[i]!;
  }
  return sharp(rgba, { raw: { width: mask.width, height: mask.height, channels: 4 } })
    .png()
    .toBuffer();
}

/** Decodes any picture to 3-channel raw at its own size (or at `size`, `fill`). */
export async function rawRgb(
  bytes: Uint8Array,
  size?: { width: number; height: number },
): Promise<{ data: Uint8Array; width: number; height: number }> {
  let img = sharp(bytes, { failOn: 'error' }).rotate().removeAlpha();
  if (size) img = img.resize(size.width, size.height, { fit: 'fill', kernel: 'lanczos3' });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

/**
 * Outpaint (G-11 task 6): pads the base to `target` aspect, centred, and returns the padded picture
 * and a mask that marks only the new area for change.
 */
export function padForOutpaint(
  base: { data: Uint8Array; width: number; height: number },
  aspect: number,
): { padded: { data: Uint8Array; width: number; height: number }; mask: RawMask } {
  const current = base.width / base.height;
  let width = base.width;
  let height = base.height;
  if (aspect > current) width = Math.round(base.height * aspect);
  else height = Math.round(base.width / aspect);
  const left = Math.floor((width - base.width) / 2);
  const top = Math.floor((height - base.height) / 2);
  const data = new Uint8Array(width * height * 3).fill(127);
  const maskData = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++) {
      const s = (y * base.width + x) * 3;
      const d = ((y + top) * width + (x + left)) * 3;
      data[d] = base.data[s]!;
      data[d + 1] = base.data[s + 1]!;
      data[d + 2] = base.data[s + 2]!;
      maskData[(y + top) * width + (x + left)] = 0;
    }
  }
  return { padded: { data, width, height }, mask: { data: maskData, width, height } };
}
