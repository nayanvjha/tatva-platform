import {
  OUTPUT_LEVEL_LABELS,
  REDESIGN_EXPORT_MAX_EDGE,
  REDESIGN_EXPORT_PAIR_MAX_WIDTH,
} from '@tatva/contracts';
import { tokens } from '@tatva/tokens';
import sharp from 'sharp';
import { burnAiTag, chipImage, tagGeometry, textImage } from '../media/ai-tag';

/**
 * EC-011a PNG drawing for J-41 (D-EC-11A03, D-EC-11A04). Pure functions of image bytes, so they are
 * tested without storage or a database. Every output is re-encoded from decoded pixels, so no
 * metadata of the source (camera, place) survives; the only metadata written is the AI manifest.
 */

const LIMIT = { limitInputPixels: 50_000_000 } as const;

/** The footer line of a before and after: says which half is AI and that it is not a plan. */
export const PAIR_FOOTER_TEXT = `After: Made with Tatva AI. ${OUTPUT_LEVEL_LABELS[1]}. Tatva AI image, not a plan.`;
/** W1.01: the level of every Tatva AI picture (OUTPUT_LEVEL_LABELS[1]). */
export const LEVEL_TEXT = OUTPUT_LEVEL_LABELS[1];
export const BEFORE_LABEL = 'Before';
export const AFTER_LABEL = 'After';

export interface PngResult {
  bytes: Buffer;
  width: number;
  height: number;
}

async function upright(input: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(input, LIMIT)
    .rotate()
    .removeAlpha()
    .png({ compressionLevel: 1 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function encode(image: sharp.Sharp, xmp: string | null): Promise<Buffer> {
  const png = image.png({ compressionLevel: 9, adaptiveFiltering: true });
  return (xmp ? png.withXmp(xmp) : png).toBuffer();
}

/**
 * The design alone: fitted inside `REDESIGN_EXPORT_MAX_EDGE` (never enlarged), with the corner tag
 * burned in again at the same place as the stored image's tag, so even an image stored before the
 * tag existed leaves Tatva marked.
 */
export async function renderRedesignPng(after: Buffer, xmp: string | null): Promise<PngResult> {
  const fitted = await sharp(after, LIMIT)
    .rotate()
    .resize({
      width: REDESIGN_EXPORT_MAX_EDGE,
      height: REDESIGN_EXPORT_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .removeAlpha()
    .png({ compressionLevel: 1 })
    .toBuffer();
  const tagged = await burnAiTag(fitted);
  // W1.01: the level words at the top-start corner, away from the burned-in tag at the bottom.
  const g = tagGeometry(tagged.width, tagged.height);
  const level = await chipImage(LEVEL_TEXT, g.height, { maxWidth: tagged.width - 2 * g.left });
  const leveled = sharp(
    await tagged.image
      .composite([{ input: level.input, left: g.left, top: g.left }])
      .removeAlpha()
      .png({ compressionLevel: 1 })
      .toBuffer(),
  );
  const bytes = await encode(leveled, xmp);
  return { bytes, width: tagged.width, height: tagged.height };
}

/** Sizes of the two halves at one shared height, within the width and height caps. */
export function pairLayout(
  before: { width: number; height: number },
  after: { width: number; height: number },
) {
  const aspectB = before.width / before.height;
  const aspectA = after.width / after.height;
  let h = Math.min(before.height, after.height, Math.round(REDESIGN_EXPORT_MAX_EDGE * 0.625));
  const gapFor = (hh: number) => Math.max(4, Math.round(hh * 0.012));
  const total = (hh: number) => Math.round(hh * aspectB) + gapFor(hh) + Math.round(hh * aspectA);
  if (total(h) > REDESIGN_EXPORT_PAIR_MAX_WIDTH) {
    h = Math.floor(REDESIGN_EXPORT_PAIR_MAX_WIDTH / (aspectB + aspectA + 0.012));
    while (h > 1 && total(h) > REDESIGN_EXPORT_PAIR_MAX_WIDTH) h -= 1;
  }
  h = Math.max(1, h);
  const gap = gapFor(h);
  const wb = Math.max(1, Math.round(h * aspectB));
  const wa = Math.max(1, Math.round(h * aspectA));
  const footer = Math.max(28, Math.round(h * 0.07));
  return { h, gap, wb, wa, footer, width: wb + gap + wa, height: h + footer };
}

/**
 * The person's photo and the design side by side at one height, "Before" and "After" chips at the
 * top corners, the "Made with Tatva AI" tag at the bottom-start of the design half only (the photo is
 * theirs), and a footer line saying which half is AI and that it is not a plan.
 */
export async function renderBeforeAfterPng(
  before: Buffer,
  after: Buffer,
  xmp: string | null,
): Promise<PngResult> {
  const b = await upright(before);
  const a = await upright(after);
  const L = pairLayout(b, a);
  const beforeHalf = await sharp(b.data).resize(L.wb, L.h, { fit: 'fill' }).png().toBuffer();
  const afterFitted = await sharp(a.data).resize(L.wa, L.h, { fit: 'fill' }).png().toBuffer();
  const afterHalf = await (await burnAiTag(afterFitted)).image.png().toBuffer();

  const g = tagGeometry(Math.min(L.wb, L.wa), L.h);
  const labelH = g.height;
  const m = g.left;
  const beforeChip = await chipImage(BEFORE_LABEL, labelH, { maxWidth: L.wb - 2 * m });
  const afterChip = await chipImage(AFTER_LABEL, labelH, { maxWidth: L.wa - 2 * m });

  const footerPad = Math.round(L.footer * 0.5);
  const footerText = await textImage(PAIR_FOOTER_TEXT, L.footer * 0.45);
  const footerLayer: sharp.OverlayOptions[] = [];
  if (footerText) {
    let words = footerText;
    const room = Math.max(1, L.width - 2 * footerPad);
    if (words.width > room) {
      const w = room;
      const h = Math.max(1, Math.floor((words.height * room) / words.width));
      words = {
        input: await sharp(words.input).resize(w, h, { fit: 'fill' }).png().toBuffer(),
        width: w,
        height: h,
      };
    }
    footerLayer.push({
      input: words.input,
      left: footerPad,
      top: L.h + Math.max(0, Math.round((L.footer - words.height) / 2)),
    });
  } else {
    // No text support in this libvips build: the label chip carries the same words.
    const chip = await chipImage(PAIR_FOOTER_TEXT, Math.round(L.footer * 0.8), {
      maxWidth: L.width - 2 * footerPad,
    });
    footerLayer.push({
      input: chip.input,
      left: footerPad,
      top: L.h + Math.round((L.footer - chip.height) / 2),
    });
  }

  const image = sharp({
    create: {
      width: L.width,
      height: L.height,
      channels: 3,
      background: tokens.semantic.surface.card,
    },
  }).composite([
    { input: beforeHalf, left: 0, top: 0 },
    { input: afterHalf, left: L.wb + L.gap, top: 0 },
    { input: beforeChip.input, left: m, top: m },
    { input: afterChip.input, left: L.wb + L.gap + m, top: m },
    ...footerLayer,
  ]);
  // Flatten the composite so the PNG has no alpha channel.
  const flat = sharp(await image.removeAlpha().png({ compressionLevel: 1 }).toBuffer());
  const bytes = await encode(flat, xmp);
  return { bytes, width: L.width, height: L.height };
}
