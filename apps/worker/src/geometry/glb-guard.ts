import sharp from 'sharp';

/**
 * AHS-P02.4 output checks. The GLB check lives in `@tatva/design` (`plan/parts/glb-guard.ts`) since
 * AHS-P03.4, because the plan GLB merge runs it too; it is re-exported here unchanged. The PNG check
 * stays here, because it needs `sharp`.
 */
export { checkGlb, GLB_EXTENSIONS, GlbRefused, MAX_GLB_BYTES, type GlbFacts } from '@tatva/design';
export const MAX_PNG_PIXELS = 4096 * 4096;

/** Checks a PNG by decoding it under `sharp`'s pixel limit; throws on anything else. */
export async function checkPng(png: Uint8Array): Promise<{ width: number; height: number }> {
  const meta = await sharp(png, { limitInputPixels: MAX_PNG_PIXELS, failOn: 'error' }).metadata();
  if (meta.format !== 'png' || !meta.width || !meta.height) throw new Error('not a PNG');
  // Decode the pixels too: a header alone can lie.
  await sharp(png, { limitInputPixels: MAX_PNG_PIXELS, failOn: 'error' }).raw().toBuffer();
  return { width: meta.width, height: meta.height };
}
