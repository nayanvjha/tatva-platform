import sharp from 'sharp';

/** Longest edge of the copy the colour is measured on (a downscaled read, never the full picture). */
const SAMPLE_EDGE = 64;

/**
 * Scenario 2 W2.02: the main colour of a picture, measured by code (never named by Tatva AI). The
 * picture is downscaled first; sharp's `dominant` colour is the most common colour bucket. Null when
 * the bytes are not a readable picture.
 */
export async function dominantHex(bytes: Buffer): Promise<string | null> {
  try {
    const small = await sharp(bytes, { failOn: 'none' })
      .rotate()
      .resize(SAMPLE_EDGE, SAMPLE_EDGE, { fit: 'inside' })
      .removeAlpha()
      .toBuffer();
    const { dominant } = await sharp(small).stats();
    return `#${[dominant.r, dominant.g, dominant.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return null;
  }
}
