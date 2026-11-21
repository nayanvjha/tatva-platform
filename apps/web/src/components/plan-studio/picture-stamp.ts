import { PLAN_DXF_DISCLAIMER } from '@tatva/design';
import { tokens } from '@tatva/tokens';

/**
 * EC-014 (D-EC-1404, spec 12.7 item 2): the 3D picture download carries the same concept-drawing
 * note and status as every other exported drawing. The picture is copied onto a new canvas with a
 * band under it holding the note; when the browser gives no 2D drawing surface the picture is not
 * offered at all (never an unlabelled drawing).
 */

/** The note under a 3D picture: the drawing disclaimer, the status ladder step, the maker. */
export function pictureNote(statusLabel: string): string {
  return `${PLAN_DXF_DISCLAIMER} Status: ${statusLabel}. Made in Tatva Plan Studio.`;
}

/** Said when the browser cannot add the note (the picture is then not downloaded). */
export const PICTURE_STAMP_FAILED =
  'This browser could not add the drawing note to the 3D picture, so it was not downloaded. Try another browser.';

/** Band height for a picture `width` wide: one line of text with room around it. */
export function bandHeight(width: number): number {
  return Math.max(40, Math.round(width / 40));
}

/**
 * A copy of `src` with the note in a band underneath, or null when no 2D context is available.
 * `make` creates the new canvas (a test passes a stand-in).
 */
export function stampPicture(
  src: HTMLCanvasElement,
  note: string,
  make: () => HTMLCanvasElement = () => document.createElement('canvas'),
): HTMLCanvasElement | null {
  const out = make();
  const band = bandHeight(src.width);
  out.width = src.width;
  out.height = src.height + band;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0);
  // Tatva chalk band, ink words (design tokens; EC-020 replaced two raw colours, D-EC-2006).
  ctx.fillStyle = tokens.color['chalk-1'];
  ctx.fillRect(0, src.height, out.width, band);
  let size = Math.round(band * 0.4);
  ctx.fillStyle = tokens.color['ink-1'];
  ctx.textBaseline = 'middle';
  ctx.font = `${size}px sans-serif`;
  // Shrink the words until the whole note fits on one line (never cut off).
  while (size > 8 && ctx.measureText(note).width > out.width - band) {
    size -= 1;
    ctx.font = `${size}px sans-serif`;
  }
  ctx.fillText(note, Math.round(band / 2), src.height + band / 2);
  return out;
}
