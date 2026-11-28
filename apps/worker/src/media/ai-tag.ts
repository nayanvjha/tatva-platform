import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { tokens } from '@tatva/tokens';

/**
 * The burned-in "Made with Tatva AI" corner tag and the XMP manifest for every `ai_output` derivative
 * (MB-8 T11; SC section 12.5 AI rule 1; prompt 68.3 placement, OD-13 default bottom-start; OD-15
 * default fields). The tag is part of the pixels so it survives sharing and screenshots; the XMP is
 * the machine-readable label (IT Amendment Rules 2026: visible label plus embedded metadata).
 */

export const AI_TAG_TEXT = 'Made with Tatva AI';

/** Tag geometry relative to the image: a chip at the bottom-start corner, scaled to the short edge. */
export function tagGeometry(width: number, height: number) {
  const short = Math.min(width, height);
  const h = Math.max(18, Math.round(short * 0.06));
  const w = Math.round(h * 5.2);
  const margin = Math.max(6, Math.round(h * 0.45));
  return {
    left: margin,
    top: height - h - margin,
    width: Math.min(w, width - 2 * margin),
    height: h,
  };
}

const require_ = createRequire(__filename);
const escXml = (v: string) => v.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

let markFont: string | null | undefined;

/**
 * The bundled IBM Plex Sans Medium file, so the words never depend on fonts installed on a server
 * (D-EC-11A04). Unless the environment already names a fontconfig file, fontconfig is pointed at a
 * small config listing only that font's folder: without it, the first text drawn makes fontconfig
 * scan every system font (measured at about 30 s on a laptop, about 0.1 s with the small config).
 */
function markFontFile(): string | null {
  if (markFont === undefined) {
    try {
      markFont = join(
        dirname(require_.resolve('@expo-google-fonts/ibm-plex-sans/package.json')),
        '500Medium/IBMPlexSans_500Medium.ttf',
      );
      if (!process.env.FONTCONFIG_FILE) {
        const dir = mkdtempSync(join(tmpdir(), 'tatva-fc-'));
        const conf = join(dir, 'fonts.conf');
        writeFileSync(
          conf,
          `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>` +
            `<dir>${escXml(dirname(markFont))}</dir><cachedir>${escXml(join(dir, 'cache'))}</cachedir>` +
            `</fontconfig>`,
        );
        process.env.FONTCONFIG_FILE = conf;
      }
    } catch {
      markFont = null;
    }
  }
  return markFont;
}

/** One line of text in the ink colour on a clear background, drawn from the bundled font file. */
export async function textImage(
  text: string,
  px: number,
  ink: string = tokens.semantic.text.primary,
): Promise<{ input: Buffer; width: number; height: number } | null> {
  const fontfile = markFontFile();
  if (!fontfile) return null;
  try {
    const { data, info } = await sharp({
      text: {
        text: `<span foreground="${ink}">${escXml(text)}</span>`,
        font: `IBM Plex Sans Medium ${Math.max(6, Math.round(px))}`,
        fontfile,
        dpi: 72,
        rgba: true,
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    return { input: data, width: info.width, height: info.height };
  } catch {
    // A libvips build without text support: the caller falls back to SVG text.
    return null;
  }
}

/**
 * A rounded, opaque chip holding one line of words (D-EC-11A04): the "Made with Tatva AI" corner tag and
 * the "Before" and "After" labels of an export. At least `minWidth` wide and never wider than
 * `maxWidth`; words that do not fit are scaled down to fit. Opaque, so the words read on any photo
 * and a chip drawn again over an older one hides it completely.
 */
export async function chipImage(
  text: string,
  height: number,
  { minWidth = 0, maxWidth }: { minWidth?: number; maxWidth: number },
): Promise<{ input: Buffer; width: number; height: number }> {
  const fill = tokens.semantic.surface.raised;
  const ink = tokens.semantic.text.primary;
  const r = Math.round(height / 2);
  const pad = Math.round(height * 0.55);
  const glyphs = await textImage(text, height * 0.5, ink);
  const want = glyphs ? glyphs.width + 2 * pad : Math.round(height * 0.32 * text.length + 2 * pad);
  const width = Math.max(1, Math.min(maxWidth, Math.max(minWidth, want)));
  const rect =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" rx="${r}" ry="${r}" fill="${fill}"/>`;
  if (!glyphs) {
    const svg =
      rect +
      `<text x="${pad}" y="${Math.round(height * 0.68)}" font-family="Helvetica, Arial, sans-serif" ` +
      `font-size="${Math.round(height * 0.5)}" font-weight="600" fill="${ink}">${escXml(text)}</text></svg>`;
    return { input: await sharp(Buffer.from(svg)).png().toBuffer(), width, height };
  }
  let words = glyphs;
  const room = Math.max(1, width - 2 * pad);
  if (words.width > room || words.height > height) {
    const scale = Math.min(room / words.width, height / words.height);
    const w = Math.max(1, Math.floor(words.width * scale));
    const h = Math.max(1, Math.floor(words.height * scale));
    words = {
      input: await sharp(words.input).resize(w, h, { fit: 'fill' }).png().toBuffer(),
      width: w,
      height: h,
    };
  }
  const input = await sharp(Buffer.from(rect + '</svg>'))
    .composite([
      {
        input: words.input,
        left: Math.round((width - words.width) / 2),
        top: Math.max(0, Math.round((height - words.height) / 2)),
      },
    ])
    .png()
    .toBuffer();
  return { input, width, height };
}

/** The corner tag for an image of this size: where it goes and its pixels. */
export async function aiTagChip(
  width: number,
  height: number,
): Promise<{ input: Buffer; left: number; top: number; width: number; height: number }> {
  const g = tagGeometry(width, height);
  const chip = await chipImage(AI_TAG_TEXT, g.height, {
    minWidth: g.width,
    maxWidth: width - 2 * g.left,
  });
  return { input: chip.input, left: g.left, top: g.top, width: chip.width, height: chip.height };
}

/** Composites the corner tag onto a decoded image; returns a sharp pipeline ready to encode. */
export async function burnAiTag(
  input: Buffer,
): Promise<{ image: sharp.Sharp; width: number; height: number }> {
  const base = sharp(input, { limitInputPixels: 50_000_000 }).rotate();
  const { data, info } = await base.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const chip = await aiTagChip(info.width, info.height);
  // Lossless intermediate: the composite adds an alpha channel, which is removed before encoding.
  const tagged = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .composite([{ input: chip.input, left: chip.left, top: chip.top }])
    .removeAlpha()
    .png({ compressionLevel: 1 })
    .toBuffer();
  return { image: sharp(tagged), width: info.width, height: info.height };
}

export interface AiXmpFields {
  runId: string;
  model: string;
  provider: string;
}

const esc = (v: string) => v.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The XMP packet written into every `ai_output` derivative (fields `tatva:*`, OD-15 default). */
export function aiXmp(f: AiXmpFields): string {
  return (
    `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about="" xmlns:tatva="https://tatva.in/ns/ai/1.0/" ` +
    `xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" ` +
    `tatva:ai_run_id="${esc(f.runId)}" tatva:model="${esc(f.model)}" tatva:provider="${esc(f.provider)}" ` +
    `tatva:generator="Tatva AI" ` +
    `Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>` +
    `</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`
  );
}
