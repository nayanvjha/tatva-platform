import fontkit from '@pdf-lib/fontkit';
import { OUTPUT_LEVEL_LABELS, type CabinetsView, type OutputLevel } from '@tatva/contracts';
import { tokens } from '@tatva/tokens';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { wrap, type PdfFonts } from './board-pdf';

/**
 * Scenario 2 W3.03: the cabinet schedule as an A4 PDF (`j40-plan-cabinet-schedule`). Pure: the job
 * hands in the cabinets view computed from the stored version by `@tatva/design`; this prints the
 * schedule (one line per module), the findings, the hardware list and the board sheet estimate.
 * Engineering notes say "Needs professional review". No price, no machine code (D-RM-06).
 */

export interface CabinetSchedulePdfInput {
  title: string;
  version: number;
  /** "3 Dec 2026". */
  date: string;
  view: CabinetsView;
  level: OutputLevel;
}

export interface CabinetSchedulePdfResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Every string drawn, in order (the fonts are subset, so tests read this). */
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

export async function renderCabinetSchedulePdf(
  input: CabinetSchedulePdfInput,
  fonts: PdfFonts,
): Promise<CabinetSchedulePdfResult> {
  const texts: string[] = [];
  const { view } = input;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${input.title}, cabinet schedule v${input.version}`);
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
  const heading = (s: string) => {
    if (y < MARGIN + FOOTER + 60) newPage();
    y -= 8;
    text(s, plexMedium, 13);
    y -= 2;
  };

  text(input.title.toUpperCase(), plexMedium, 10, ink3);
  y -= 4;
  text('Cabinet schedule', spectral, 26);
  y -= 4;
  text(`Plan version ${input.version}. ${OUTPUT_LEVEL_LABELS[input.level]}.`, plex, 10, ink3);
  text(
    'Sizes in millimetres, width by height by depth. Module sizes come from the Tatva module library; those marked as Tatva assumptions need a professional to confirm them.',
    plex,
    9,
    ink3,
  );

  if (view.runs.length === 0) {
    heading('Runs');
    text('No cabinet runs on this version.', plex, 10, ink3);
  }
  view.runs.forEach((r, i) => {
    heading(
      `Run ${i + 1}: ${r.run.tier === 'wall' ? 'wall units' : 'floor units'}, ${r.run.length_mm.toLocaleString('en-IN')} mm (${r.state === 'checked' ? 'checked' : 'draft, has findings to fix'})`,
    );
    text(
      `Carcass ${view.schedule.find((s) => s.run_id === r.run.id && s.kind !== 'open' && s.kind !== 'filler')?.material ?? 'not set'}; shutters ${r.run.shutter_finish ?? 'finish not chosen'}; ${r.run.hardware === 'soft_close' ? 'soft-close' : 'standard'} hardware.`,
      plex,
      9,
      ink3,
    );
    for (const s of view.schedule.filter((x) => x.run_id === r.run.id))
      text(
        `${s.position}. ${s.label}: ${s.width_mm} x ${s.height_mm} x ${s.depth_mm}${s.kind === 'open' ? ' (left open)' : ''}`,
        plex,
        10,
        ink,
        8,
      );
  });

  heading('Findings');
  if (view.findings.length === 0) text('None.', plex, 10, ink3);
  for (const f of view.findings)
    text(
      `${f.severity === 'error' ? 'To fix' : 'Note'}: ${f.message}${f.source ? ` (${f.source})` : ''}`,
      plex,
      10,
    );

  heading('Hardware');
  if (view.hardware.length === 0) text('None.', plex, 10, ink3);
  for (const h of view.hardware) text(`${h.description}: ${h.quantity}`, plex, 10);

  heading('Board sheets (estimate)');
  if (view.sheets.length === 0) text('None.', plex, 10, ink3);
  for (const s of view.sheets)
    text(`${s.material}: ${s.sheets} sheets (${s.parts_area_m2} square metres of parts)`, plex, 10);
  if (view.sheets[0]) text(view.sheets[0].basis, plex, 9, ink3);
  text(
    'Needs professional review: the parts, hardware and sheet counts are worked out from the module library, not from a supplier. The cut list is a separate CSV download; no machine code is made.',
    plex,
    9,
    ink3,
  );

  const footer = `${input.title} · Cabinet schedule v${input.version} · Made on Tatva · ${input.date}`;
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
  return { bytes, pageCount: pages.length, texts };
}
