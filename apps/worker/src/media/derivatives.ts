import type sharp from 'sharp';

/** Decompression-bomb guard: 50 megapixels is far above any phone camera. */
export const MAX_INPUT_PIXELS = 50_000_000;
/** NFR-10: stored display images are at most 1.5 MB. */
export const DISPLAY_MAX_BYTES = 1_572_864;

/** One JPEG encode: the longest edge it may have (null keeps the size) and its quality. */
export interface Rendition {
  edge: number | null;
  quality: number;
  /** Output format; absent means JPEG, so the P5 rungs encode exactly as before (MB-2). */
  format?: 'jpeg' | 'webp';
}

/**
 * A derivative is its first rendition, then, while the bytes exceed `maxBytes`, each step of the
 * ladder in turn. The last step is kept even if still over the budget (D-P5-03).
 */
export interface DerivativeSpec {
  first: Rendition;
  ladder?: readonly Rendition[];
  maxBytes?: number;
}

/** J-12 and the crop render (D-P6-20) use the same ladder; this is its only definition. */
export const DERIVATIVES = {
  original: { first: { edge: null, quality: 90 } },
  display: {
    first: { edge: 2048, quality: 82 },
    ladder: [
      { edge: 2048, quality: 72 },
      { edge: 1600, quality: 70 },
      { edge: 1280, quality: 65 },
    ],
    maxBytes: DISPLAY_MAX_BYTES,
  },
  thumb: { first: { edge: 640, quality: 75 } },
  /** MB-2 tile rungs (21/04 section 3.3): WebP, 800 and 400 px on the long edge. */
  w800: { first: { edge: 800, quality: 78, format: 'webp' } },
  w400: { first: { edge: 400, quality: 75, format: 'webp' } },
  /**
   * MB-8 AI outputs (prompt 09 T11): the same ladder shape as `display`, edge 2048 q82, within
   * NFR-10's 1.5 MB. Only `media/ai-output.ts` uses it; existing purposes are unchanged.
   */
  ai_output: {
    first: { edge: 2048, quality: 82 },
    ladder: [
      { edge: 2048, quality: 72 },
      { edge: 1600, quality: 70 },
      { edge: 1280, quality: 65 },
    ],
    maxBytes: DISPLAY_MAX_BYTES,
  },
} as const satisfies Record<string, DerivativeSpec>;

export interface EncodedDerivative {
  bytes: Buffer;
  width: number;
  height: number;
  /** The rendition that produced `bytes`. */
  rendition: Rendition;
}

/**
 * Encodes one derivative from a fresh pipeline per attempt (`source` must return a new
 * `sharp` instance each call). Progressive mozjpeg, no metadata (sharp writes none unless
 * asked), never enlarged. The same pixels and spec give the same bytes.
 */
export async function encodeDerivative(
  source: () => sharp.Sharp,
  spec: DerivativeSpec,
): Promise<EncodedDerivative> {
  let out = await encode(source, spec.first);
  for (const step of spec.ladder ?? []) {
    if (spec.maxBytes === undefined || out.bytes.length <= spec.maxBytes) break;
    out = await encode(source, step);
  }
  return out;
}

async function encode(source: () => sharp.Sharp, rendition: Rendition) {
  const img =
    rendition.edge === null
      ? source()
      : source().resize(rendition.edge, rendition.edge, {
          fit: 'inside',
          withoutEnlargement: true,
        });
  const encoder =
    rendition.format === 'webp'
      ? img.webp({ quality: rendition.quality })
      : img.jpeg({ quality: rendition.quality, progressive: true, mozjpeg: true });
  const { data, info } = await encoder.toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, rendition };
}

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class CropGeometryError extends Error {
  override name = 'CropGeometryError';
}

/**
 * Maps a normalised crop (0 to 1 per axis, validated by `ImageCrop` in the API) onto an image of
 * `width` by `height` pixels: rounded to whole pixels, clamped inside the image, at least 1 px.
 * Refuses non-finite numbers and empty images instead of passing NaN or negative offsets on to
 * the decoder.
 */
export function cropToPixels(
  crop: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): PixelRect {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new CropGeometryError(`image size ${width} x ${height} is not a positive whole size`);
  }
  for (const [key, value] of Object.entries({ x: crop.x, y: crop.y, w: crop.w, h: crop.h })) {
    if (!Number.isFinite(value)) throw new CropGeometryError(`crop ${key} is not a finite number`);
  }
  const left = Math.min(width - 1, Math.max(0, Math.round(crop.x * width)));
  const top = Math.min(height - 1, Math.max(0, Math.round(crop.y * height)));
  return {
    left,
    top,
    width: Math.max(1, Math.min(width - left, Math.round(crop.w * width))),
    height: Math.max(1, Math.min(height - top, Math.round(crop.h * height))),
  };
}

/** `files.variants_meta` entries (D-P8-23): `{ w, h, bytes }` per derivative written. */
export function sizesOf<K extends string>(
  encoded: Record<K, EncodedDerivative>,
): Record<K, { w: number; h: number; bytes: number }> {
  const out = {} as Record<K, { w: number; h: number; bytes: number }>;
  for (const key of Object.keys(encoded) as K[]) {
    const e = encoded[key];
    out[key] = { w: e.width, h: e.height, bytes: e.bytes.length };
  }
  return out;
}
