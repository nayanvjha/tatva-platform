import sharp from 'sharp';
import { tokens } from '@tatva/tokens';

/**
 * The burned-in "Made with AI" corner tag and the XMP manifest for every `ai_output` derivative
 * (MB-8 T11; SC section 12.5 AI rule 1; prompt 68.3 placement, OD-13 default bottom-start; OD-15
 * default fields). The tag is part of the pixels so it survives sharing and screenshots; the XMP is
 * the machine-readable label (IT Amendment Rules 2026: visible label plus embedded metadata).
 */

export const AI_TAG_TEXT = 'Made with AI';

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

function tagSvg(width: number, height: number): Buffer {
  const fill = tokens.semantic.surface.raised;
  const ink = tokens.semantic.text.primary;
  const r = Math.round(height / 2);
  const font = Math.round(height * 0.5);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect x="0" y="0" width="${width}" height="${height}" rx="${r}" ry="${r}" fill="${fill}" fill-opacity="0.92"/>` +
      `<text x="${Math.round(height * 0.55)}" y="${Math.round(height * 0.68)}" font-family="Helvetica, Arial, sans-serif" ` +
      `font-size="${font}" font-weight="600" fill="${ink}">${AI_TAG_TEXT}</text></svg>`,
  );
}

/** Composites the corner tag onto a decoded image; returns a sharp pipeline ready to encode. */
export async function burnAiTag(
  input: Buffer,
): Promise<{ image: sharp.Sharp; width: number; height: number }> {
  const base = sharp(input, { limitInputPixels: 50_000_000 }).rotate();
  const { data, info } = await base.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const g = tagGeometry(info.width, info.height);
  // Lossless intermediate: the composite adds an alpha channel, which is removed before encoding.
  const tagged = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .composite([{ input: tagSvg(g.width, g.height), left: g.left, top: g.top }])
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
