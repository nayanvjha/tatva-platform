import { Vibrant } from 'node-vibrant/node';
import sharp from 'sharp';
import phash from 'sharp-phash';
import { rgbaToThumbHash } from 'thumbhash';

/** One `file_features.dominant_colours` entry: lower-case hex, weight 0 to 1, where it came from. */
export interface Colour {
  hex: string;
  weight: number;
  role: string;
}

export interface Features {
  /** ThumbHash of the w400 rung, base64 (MB-1 `placeholder.ts` and expo-image read it). */
  placeholderHash: string;
  /** 64-bit DCT perceptual hash of `display` as a signed BIGINT (PostgreSQL has no unsigned). */
  phash: bigint;
  /** At most six: sharp's dominant colour first, then node-vibrant swatches by population. */
  colours: Colour[];
}

const MAX_COLOURS = 6;
const SWATCHES = ['Vibrant', 'Muted', 'DarkVibrant', 'DarkMuted', 'LightVibrant', 'LightMuted'];

const hex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** A 64-character 0/1 string as a signed 64-bit integer (two's complement). */
export function bitsToSigned64(bits: string): bigint {
  if (!/^[01]{64}$/.test(bits)) throw new Error('phash must be 64 bits');
  const unsigned = BigInt(`0b${bits}`);
  return unsigned >= 1n << 63n ? unsigned - (1n << 64n) : unsigned;
}

/** Hamming distance between two signed 64-bit hashes. */
export function hamming(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/**
 * MB-2 image features (prompt 03 section 8.3, 21/04 section 4). Colours and the placeholder come
 * from the small WebP rung (cheap); the perceptual hash from `display`, which stays within 0 to 2
 * bits of a WebP re-encode of the same picture (tested). Pure: no database, no storage.
 */
export async function computeFeatures(buffers: {
  display: Buffer;
  w400: Buffer;
}): Promise<Features> {
  const { data, info } = await sharp(buffers.w400)
    .resize(100, 100, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const placeholderHash = Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString(
    'base64',
  );

  const bits = await phash(buffers.display);

  const stats = await sharp(buffers.w400).stats();
  const colours: Colour[] = [
    {
      hex: toHex(stats.dominant.r, stats.dominant.g, stats.dominant.b),
      weight: 1,
      role: 'dominant',
    },
  ];
  // node-vibrant reads PNG reliably; the w400 rung is small, so the re-encode is cheap.
  const png = await sharp(buffers.w400).png().toBuffer();
  const palette = await Vibrant.from(png).getPalette();
  const swatches = SWATCHES.flatMap((role) => {
    const s = palette[role];
    return s && s.population > 0
      ? [{ role, hex: s.hex.toLowerCase(), population: s.population }]
      : [];
  }).sort((x, y) => y.population - x.population);
  const total = swatches.reduce((sum, s) => sum + s.population, 0);
  for (const s of swatches) {
    if (colours.length >= MAX_COLOURS) break;
    if (colours.some((c) => c.hex === s.hex)) continue;
    colours.push({
      hex: s.hex,
      weight: Math.round((s.population / total) * 1000) / 1000,
      role: s.role,
    });
  }
  return { placeholderHash, phash: bitsToSigned64(bits), colours };
}
