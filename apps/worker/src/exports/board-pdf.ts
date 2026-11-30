import fontkit from '@pdf-lib/fontkit';
import { presentedPlacements, type CanvasDoc, type Placement } from '@tatva/core';
import { tokens } from '@tatva/tokens';
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';

/**
 * J-25 board PDF (A4 phase 11.5; prompt 62.2 "PDF content"; D-A4-12). Pure: the job hands in the
 * canvas, what each item is, the image bytes already cropped and resized, and the fonts; this
 * returns the PDF. Page units are A4 points, so the canvas maps one to one. Every AI item keeps
 * "Made with Tatva AI" with "Concept. Not to scale." under it; no switch removes them. No VerifiedBadge
 * is printed: an idea's source links the live profile, which checks status when opened.
 */

export interface PdfItem {
  id: string;
  kind: string;
  /** False when the source is gone: a blank on page 1, "No longer available on Tatva" on Sources. */
  available: boolean;
  title: string;
  professional: { name: string; slug: string } | null;
  /** The professional is no longer listed (verification lost): no link. */
  professionalListed: boolean;
  noteText: string | null;
  swatch: { hex: string; name: string } | null;
}

export interface PdfSpec {
  boardName: string;
  ownerShort: string;
  /** "5 Oct 2026". */
  date: string;
  doc: CanvasDoc;
  items: ReadonlyMap<string, PdfItem>;
  /** JPEG bytes per placement id, already cropped to the placement; missing means left blank. */
  images: ReadonlyMap<string, Uint8Array>;
  includeSources: boolean;
  includeNotes: boolean;
  /** "https://tatva.in" style origin for live profile links. */
  webOrigin: string;
}

export interface PdfFonts {
  spectral: Uint8Array;
  plex: Uint8Array;
  plexMedium: Uint8Array;
}

const A4 = { landscape: [842, 595], portrait: [595, 842] } as const;
const MARGIN = 40;
const FOOTER = 28;
const CANVAS_TYPE = { title: 32, heading: 21, body: 15, caption: 13, eyebrow: 12 } as const;
const LEADING = 1.3;

const hex = (h: string) => {
  const v = h.replace('#', '');
  return rgb(
    parseInt(v.slice(0, 2), 16) / 255,
    parseInt(v.slice(2, 4), 16) / 255,
    parseInt(v.slice(4, 6), 16) / 255,
  );
};
const C = tokens.color;
const GROUND = { ivory: C['chalk-1'], white: C.white, charcoal: C['ink-1'] } as const;
const INK = {
  ink: C['ink-1'],
  graphite: C['ink-2'],
  bronze: C.brand,
  ivory: C['chalk-1'],
} as const;

/** Words wrapped to a width with a font at a size. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** A file name a phone and WhatsApp accept: "Living room, Sector 56, Tatva board.pdf". */
export function pdfFileName(boardName: string): string {
  const safe = [...boardName]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe || 'Board'}, Tatva board.pdf`;
}

export function sourceLine(item: PdfItem, webOrigin: string): string {
  if (!item.available) return 'No longer available on Tatva';
  switch (item.kind) {
    case 'idea':
      if (!item.professional || !item.professionalListed)
        return 'Work from a professional no longer listed on Tatva';
      return `Work by ${item.professional.name}. See the live profile: ${webOrigin.replace(/^https?:\/\//, '')}/professionals/${item.professional.slug}`;
    case 'ai_design':
      return 'Made with Tatva AI. Level 1: Visual idea only. A concept to discuss with a professional. Not to scale.';
    case 'note':
      return item.noteText ?? '';
    case 'colour_swatch':
    case 'material_swatch':
      return 'A Tatva colour name, not a paint brand shade.';
    default:
      return '';
  }
}

const SECTIONS: { head: string; kinds: string[] }[] = [
  { head: 'Ideas', kinds: ['idea'] },
  { head: 'Tatva AI designs', kinds: ['ai_design'] },
  { head: 'Products and materials', kinds: ['product', 'material_swatch'] },
  { head: 'Your photos', kinds: ['own_photo'] },
  { head: 'Notes and colours', kinds: ['note', 'colour_swatch'] },
];

export interface PdfResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Every string drawn, in order: the embedded fonts are subset, so tests read this. */
  texts: string[];
}

let drawn: string[] = [];
function draw(page: PDFPage, text: string, options: Parameters<PDFPage['drawText']>[1]) {
  drawn.push(text);
  page.drawText(text, options);
}

export async function renderBoardPdf(spec: PdfSpec, fonts: PdfFonts): Promise<PdfResult> {
  drawn = [];
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(spec.boardName);
  pdf.setCreator('Tatva');
  pdf.setProducer('Tatva');
  const spectral = await pdf.embedFont(fonts.spectral, { subset: true });
  const plex = await pdf.embedFont(fonts.plex, { subset: true });
  const plexMedium = await pdf.embedFont(fonts.plexMedium, { subset: true });
  const [pw, ph] = A4[spec.doc.orientation];
  const dark = spec.doc.background === 'charcoal';
  const ink2 = hex(dark ? C['ember-text2'] : C['ink-3']);

  // Page 1: the arrangement on its ground, clipped to the page.
  const page = pdf.addPage([pw, ph]);
  page.drawRectangle({
    x: 0,
    y: 0,
    width: pw,
    height: ph,
    color: hex(GROUND[spec.doc.background]),
  });
  const placed = presentedPlacements(spec.doc).filter((p) => {
    if (p.kind !== 'item') return true;
    const item = spec.items.get(p.item_id);
    return spec.includeNotes || item?.kind !== 'note';
  });
  const embedded = new Map<string, PDFImage>();
  for (const p of placed) {
    const bytes = spec.images.get(p.id);
    if (bytes) embedded.set(p.id, await pdf.embedJpg(bytes));
  }
  for (const p of placed)
    drawPlacement(
      page,
      p,
      spec,
      embedded.get(p.id) ?? null,
      { spectral, plex, plexMedium },
      ph,
      dark,
    );
  const footer1 = `${spec.boardName} · ${spec.ownerShort} · Made on Tatva · ${spec.date}`;

  // Sources pages (prompt 62.2): a ruled list, continued over pages.
  if (spec.includeSources) {
    const [sw, sh] = A4.portrait;
    let sp = pdf.addPage([sw, sh]);
    let y = sh - MARGIN;
    const newPage = () => {
      sp = pdf.addPage([sw, sh]);
      y = sh - MARGIN;
    };
    draw(sp, spec.boardName.toUpperCase(), {
      x: MARGIN,
      y: y - 12,
      size: 10,
      font: plexMedium,
      color: hex(C['ink-3']),
    });
    y -= 22;
    draw(sp, 'Sources', { x: MARGIN, y: y - 26, size: 26, font: spectral, color: hex(C['ink-1']) });
    y -= 44;
    const seen = new Set<string>();
    const rows = spec.doc.placements
      .filter((p): p is Extract<Placement, { kind: 'item' }> => p.kind === 'item')
      .map((p) => spec.items.get(p.item_id))
      .filter((i): i is PdfItem => !!i && !seen.has(i.id) && (seen.add(i.id), true))
      .filter((i) => spec.includeNotes || i.kind !== 'note');
    for (const section of SECTIONS) {
      const list = rows.filter((r) => section.kinds.includes(r.kind));
      if (list.length === 0) continue;
      if (y < MARGIN + FOOTER + 60) newPage();
      draw(sp, section.head, {
        x: MARGIN,
        y: y - 14,
        size: 13,
        font: plexMedium,
        color: hex(C['ink-1']),
      });
      y -= 22;
      for (const item of list) {
        const title =
          item.kind === 'note'
            ? 'Note'
            : (item.kind === 'colour_swatch' || item.kind === 'material_swatch') && item.swatch
              ? `${item.swatch.name}, ${item.swatch.hex.toUpperCase()}`
              : item.title || 'Item';
        const body = wrap(sourceLine(item, spec.webOrigin), plex, 10, sw - MARGIN * 2);
        const need = 16 + body.length * 14 + 10;
        if (y - need < MARGIN + FOOTER) newPage();
        sp.drawLine({
          start: { x: MARGIN, y },
          end: { x: sw - MARGIN, y },
          thickness: 0.5,
          color: hex(C.n1),
        });
        y -= 16;
        draw(sp, title, { x: MARGIN, y, size: 12, font: plexMedium, color: hex(C['ink-1']) });
        if (item.kind === 'ai_design') drawAiTag(sp, sw - MARGIN - 78, y - 3, plex);
        for (const line of body) {
          y -= 14;
          draw(sp, line, { x: MARGIN, y, size: 10, font: plex, color: hex(C['ink-2']) });
        }
        y -= 12;
      }
      y -= 8;
    }
  }

  // Footers and page numbers once the count is known.
  const pages = pdf.getPages();
  const total = pages.length;
  pages.forEach((pg, i) => {
    const { width } = pg.getSize();
    const onDark = i === 0 && dark;
    pg.drawLine({
      start: { x: MARGIN / 2, y: FOOTER },
      end: { x: width - MARGIN / 2, y: FOOTER },
      thickness: 0.5,
      color: hex(onDark ? C['ink-2'] : C.n1),
    });
    const text =
      i === 0
        ? footer1
        : i === total - 1
          ? `Made on Tatva, ${spec.date}. Prices and availability may have changed since.`
          : spec.boardName;
    draw(pg, text, {
      x: MARGIN / 2,
      y: FOOTER - 12,
      size: 8,
      font: plex,
      color: onDark ? ink2 : hex(C['ink-3']),
    });
    draw(pg, `Page ${i + 1} of ${total}`, {
      x: width - MARGIN / 2 - plex.widthOfTextAtSize(`Page ${i + 1} of ${total}`, 8),
      y: FOOTER - 12,
      size: 8,
      font: plex,
      color: onDark ? ink2 : hex(C['ink-3']),
    });
    if (i === total - 1) {
      draw(pg, '[COUNSEL: PDF export footer and image rights line]', {
        x: MARGIN / 2,
        y: FOOTER - 22,
        size: 7,
        font: plex,
        color: onDark ? ink2 : hex(C['ink-3']),
      });
    }
  });
  const bytes = await pdf.save();
  return { bytes, pageCount: total, texts: drawn };
}

function drawAiTag(page: PDFPage, x: number, y: number, font: PDFFont) {
  const label = 'Made with Tatva AI';
  const w = font.widthOfTextAtSize(label, 8) + 12;
  page.drawRectangle({
    x,
    y,
    width: w,
    height: 14,
    color: rgb(1, 1, 1),
    opacity: 0.92,
    borderColor: hex(C.n1),
    borderWidth: 0.5,
  });
  draw(page, label, { x: x + 6, y: y + 4, size: 8, font, color: hex(C['ink-1']) });
}

function drawPlacement(
  page: PDFPage,
  p: Placement,
  spec: PdfSpec,
  image: PDFImage | null,
  fonts: { spectral: PDFFont; plex: PDFFont; plexMedium: PDFFont },
  ph: number,
  dark: boolean,
) {
  // PDF y grows upwards; the canvas grows down.
  const x = p.x;
  const y = ph - p.y - p.h;
  if (p.kind === 'label') {
    const size = CANVAS_TYPE[p.size];
    const font =
      p.font === 'spectral' ? fonts.spectral : p.size === 'eyebrow' ? fonts.plexMedium : fonts.plex;
    const colour = hex(dark && p.colour === 'ink' ? INK.ivory : INK[p.colour]);
    const text = p.size === 'eyebrow' ? p.text.toUpperCase() : p.text;
    let ly = ph - p.y - size;
    for (const line of wrap(text, font, size, p.w)) {
      const lw = font.widthOfTextAtSize(line, size);
      const lx = p.align === 'centre' ? x + (p.w - lw) / 2 : p.align === 'right' ? x + p.w - lw : x;
      draw(page, line, { x: lx, y: ly, size, font, color: colour });
      ly -= size * LEADING;
    }
    return;
  }
  const item = spec.items.get(p.item_id);
  if (!item || !item.available) {
    // Left blank at its place (prompt 62.2 edge case).
    return;
  }
  if (item.kind === 'note' && item.noteText) {
    page.drawRectangle({
      x,
      y,
      width: p.w,
      height: p.h,
      color: hex(C.surface),
      borderColor: hex(C.n1),
      borderWidth: 0.5,
    });
    let ny = ph - p.y - 12 - 11;
    for (const line of wrap(item.noteText, fonts.plex, 11, p.w - 24)) {
      if (ny < y + 8) break;
      draw(page, line, { x: x + 12, y: ny, size: 11, font: fonts.plex, color: hex(C['ink-1']) });
      ny -= 11 * LEADING;
    }
    return;
  }
  if ((item.kind === 'colour_swatch' || item.kind === 'material_swatch') && item.swatch) {
    page.drawRectangle({ x, y, width: p.w, height: p.h, color: hex(item.swatch.hex) });
    if (p.caption) {
      const c = dark ? hex(C['ember-text']) : hex(C['ink-1']);
      draw(page, item.swatch.name, { x, y: y - 11, size: 9, font: fonts.plex, color: c });
      draw(page, item.swatch.hex.toUpperCase(), {
        x,
        y: y - 22,
        size: 9,
        font: fonts.plex,
        color: dark ? hex(C['ember-text2']) : hex(C['ink-3']),
      });
    }
    return;
  }
  if (image) page.drawImage(image, { x, y, width: p.w, height: p.h });
  else page.drawRectangle({ x, y, width: p.w, height: p.h, color: hex(C['chalk-3']) });
  if (item.kind === 'ai_design') {
    drawAiTag(page, x + 6, y + 6, fonts.plex);
    if (p.caption) {
      draw(page, 'Concept. Not to scale.', {
        x,
        y: y - 11,
        size: 8,
        font: fonts.plex,
        color: dark ? hex(C['ember-text2']) : hex(C['ink-3']),
      });
    }
  }
}
