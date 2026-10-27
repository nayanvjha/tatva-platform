/**
 * The derivative ladder (P5 D-P5-03, MB-2, MB-8), shared by the worker's J-12, J-33 and crop
 * render and by the staging sample-content seed (first-open, D-FO-04), so every stored rung of
 * every file is encoded the same way. Moved here from apps/worker/src/media/derivatives.ts, which
 * re-exports it. Callers pass their own `sharp` pipeline; this module only needs its type.
 */
/**
 * The part of a `sharp` pipeline the ladder uses. Structural, so this package needs no `sharp`
 * dependency; a real `sharp.Sharp` satisfies it.
 */
export interface SharpPipeline {
  resize(
    width: number,
    height: number,
    options: { fit: 'inside'; withoutEnlargement: boolean },
  ): SharpPipeline;
  webp(options: { quality: number }): SharpPipeline;
  jpeg(options: { quality: number; progressive: boolean; mozjpeg: boolean }): SharpPipeline;
  toBuffer(options: {
    resolveWithObject: true;
  }): Promise<{ data: Buffer; info: { width: number; height: number } }>;
}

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
  source: () => SharpPipeline,
  spec: DerivativeSpec,
): Promise<EncodedDerivative> {
  let out = await encode(source, spec.first);
  for (const step of spec.ladder ?? []) {
    if (spec.maxBytes === undefined || out.bytes.length <= spec.maxBytes) break;
    out = await encode(source, step);
  }
  return out;
}

async function encode(source: () => SharpPipeline, rendition: Rendition) {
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
