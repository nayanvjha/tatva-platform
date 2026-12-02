import fontkit from '@pdf-lib/fontkit';
import {
  DESIGN_OUTPUT_STATUS_HINTS,
  DESIGN_OUTPUT_STATUS_LABELS,
  DESIGN_SPEC_SOURCE_LABELS,
  DESIGN_SPEC_SURFACE_LABELS,
  OUTPUT_LEVEL_LABELS,
  outputLevel,
  type DesignSpec,
  type DesignSpecMeasure,
  type DesignSpecPiece,
  type OutputLevelResult,
} from '@tatva/contracts';
import { tokens } from '@tatva/tokens';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { wrap, type PdfFonts } from './board-pdf';

/**
 * AI3-08: the design specification as an A4 PDF (J-41, kind `spec_pdf`). Pure: the job hands in
 * the spec the API stored on the export row; this prints it as it is, with the output level and
 * the design status on every page. Every size says where it comes from and the open items are
 * printed in full, so the file never reads as more certain than the spec. No price, no brand
 * claim beyond the catalogue product's own name.
 */

export interface SpecPdfInput {
  title: string;
  /** "2 Dec 2026". */
  date: string;
  spec: DesignSpec;
}

export interface SpecPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  level: OutputLevelResult;
  /** Every string drawn, in order: the fonts are subset, so tests read this. */
  texts: string[];
}

const A4: [number, number] = [595, 842];
const MARGIN = 40;
const FOOTER = 34;
const C = tokens.color;
const hex = (h: string) => {
  const v = h.replace('#', '');
  return rgb(
    parseInt(v.slice(0, 2), 16) / 255,
    parseInt(v.slice(2, 4), 16) / 255,
    parseInt(v.slice(4, 6), 16) / 255,
  );
};

/** "4,200 mm", or "4,200 mm (estimated)" for a size not measured on site. */
export function measureText(m: DesignSpecMeasure): string {
  const value = `${m.value_mm.toLocaleString('en-IN')} mm`;
  if (m.state === 'site_verified') return `${value} (measured on site)`;
  if (m.state === 'calibrated') return `${value} (scaled, not measured on site)`;
  return `${value} (estimated)`;
}

export function pieceSizeText(p: DesignSpecPiece): string {
  if (!p.size) return 'No size yet';
  const s = p.size;
  const size = `${s.width_mm} x ${s.depth_mm} x ${s.height_mm} mm (W x D x H)`;
  return `${size}. ${p.source ? DESIGN_SPEC_SOURCE_LABELS[p.source] : ''}`.trim();
}

export async function renderSpecPdf(input: SpecPdfInput, fonts: PdfFonts): Promise<SpecPdfResult> {
  const texts: string[] = [];
  const { spec } = input;
  const level = outputLevel({ designStatus: spec.design_status });
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${input.title}, design specification`);
  pdf.setCreator('Tatva');
  pdf.setProducer('Tatva');
  const spectral = await pdf.embedFont(fonts.spectral, { subset: true });
  const plex = await pdf.embedFont(fonts.plex, { subset: true });
  const plexMedium = await pdf.embedFont(fonts.plexMedium, { subset: true });
  const [pw, ph] = A4;
  const width = pw - MARGIN * 2;
  const ink = hex(C['ink-1']);
  const ink3 = hex(C['ink-3']);

  let page: PDFPage = pdf.addPage(A4);
  let y = ph - MARGIN;
  const ground = (p: PDFPage) =>
    p.drawRectangle({ x: 0, y: 0, width: pw, height: ph, color: hex(C['chalk-1']) });
  ground(page);
  const newPage = () => {
    page = pdf.addPage(A4);
    ground(page);
    y = ph - MARGIN;
  };
  const text = (s: string, font: PDFFont, size: number, color = ink, indent = 0) => {
    for (const line of wrap(s, font, size, width - indent)) {
      if (y - size * 1.4 < MARGIN + FOOTER) newPage();
      texts.push(line);
      page.drawText(line, { x: MARGIN + indent, y: y - size, size, font, color });
      y -= size * 1.4;
    }
  };
  const gap = (h: number) => {
    y -= h;
  };
  const heading = (s: string) => {
    if (y < MARGIN + FOOTER + 60) newPage();
    gap(8);
    text(s, plexMedium, 13);
    gap(2);
  };

  text(input.title.toUpperCase(), plexMedium, 10, ink3);
  gap(4);
  text('Design specification', spectral, 26);
  gap(4);
  text(
    `${DESIGN_OUTPUT_STATUS_LABELS[spec.design_status]}. ${DESIGN_OUTPUT_STATUS_HINTS[spec.design_status]}`,
    plex,
    11,
  );
  text(OUTPUT_LEVEL_LABELS[level.output_level], plex, 10, ink3);
  if (spec.concept?.label)
    text(`From the Tatva AI design "${spec.concept.label}".`, plex, 10, ink3);

  heading('Room');
  if (spec.room) {
    text(`Width: ${measureText(spec.room.width)}`, plex, 10);
    text(`Depth: ${measureText(spec.room.depth)}`, plex, 10);
    text(`Ceiling height: ${measureText(spec.room.ceiling_height)}`, plex, 10);
    for (const o of spec.room.openings) {
      text(
        `${o.kind === 'door' ? 'Door' : 'Window'} on the ${o.wall} wall: ${measureText(o.width)} wide, ${o.height_mm} mm high`,
        plex,
        10,
      );
    }
  } else {
    text('No room with sizes yet.', plex, 10, ink3);
  }

  heading('Pieces');
  if (spec.pieces.length === 0) text('No pieces yet.', plex, 10, ink3);
  for (const p of spec.pieces) {
    text(`${p.name}${p.placed ? '' : ' (not placed in the room)'}`, plexMedium, 10);
    text(pieceSizeText(p), plex, 10, ink, 10);
    const from = p.product
      ? `${p.source_note} ${p.product.brand}, ${p.product.name}.`
      : p.source_note;
    if (from) text(from, plex, 9, ink3, 10);
    gap(2);
  }

  heading('Materials');
  if (spec.materials.length === 0) text('No materials named yet.', plex, 10, ink3);
  for (const m of spec.materials) {
    text(`${DESIGN_SPEC_SURFACE_LABELS[m.surface]}: ${m.name}`, plex, 10);
    if (m.note) text(`${m.note.title}. ${m.note.text}`, plex, 9, ink3, 10);
  }

  heading('Lighting');
  for (const l of spec.lighting_points) {
    text(
      `Switch board on the ${l.wall} wall, ${measureText(l.position)} along it, ${l.height_mm} mm above the floor`,
      plex,
      10,
    );
  }
  for (const idea of spec.lighting_ideas) text(`Idea: ${idea}`, plex, 10);
  if (spec.lighting_points.length === 0 && spec.lighting_ideas.length === 0)
    text('No lighting named yet.', plex, 10, ink3);

  heading('Open items');
  if (spec.open_items.length === 0) text('None.', plex, 10, ink3);
  for (const o of spec.open_items) text(o.text, plex, 10);

  const footer = `${input.title} · Design specification · Made on Tatva · ${input.date} · ${OUTPUT_LEVEL_LABELS[level.output_level]}`;
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const line = `${footer} · Page ${i + 1} of ${pages.length}`;
    for (const [n, part] of wrap(line, plex, 8, width).entries()) {
      texts.push(part);
      p.drawText(part, {
        x: MARGIN,
        y: MARGIN - 4 + (FOOTER - 20) - n * 10,
        size: 8,
        font: plex,
        color: ink3,
      });
    }
  });
  const bytes = await pdf.save();
  return { bytes, pageCount: pages.length, level, texts };
}
