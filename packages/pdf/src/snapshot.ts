import {
  SPATIAL_BAND_LABELS,
  SPATIAL_PILLAR_LABELS,
  type SpatialSnapshotReport,
} from '@tatva/contracts';
import { type PDFFont, PDFDocument, rgb, StandardFonts } from 'pdf-lib';

/**
 * SI-006: render the one-page Spatial Snapshot report to a PDF. Pure and deterministic: it takes the
 * assembled report (`assembleSnapshotReport`, which already fixed `generatedAt`) and returns the PDF
 * bytes, with no I/O, no clock and no network. Uses pdf-lib's built-in Helvetica so it runs the same
 * in the browser (the in-app download) and in the worker (the export job). It never presents an
 * estimate as measured, nor the score as a professional assessment: the honest caveat and the
 * limitations note are drawn on every copy.
 */

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 50;
const INK = rgb(0.17, 0.15, 0.13);
const MUTED = rgb(0.47, 0.44, 0.4);
const ACCENT = rgb(0.6, 0.42, 0.23);

/** Split text into lines no wider than `maxWidth` at `size`, breaking on spaces. */
function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderSpatialSnapshotPdf(report: SpatialSnapshotReport): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([A4.w, A4.h]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const contentWidth = A4.w - MARGIN * 2;
  let y = A4.h - MARGIN;

  const line = (text: string, size: number, f: PDFFont, color = INK, gap = 6) => {
    page.drawText(text, { x: MARGIN, y: y - size, size, font: f, color });
    y -= size + gap;
  };
  const paragraph = (text: string, size: number, f: PDFFont, color = MUTED) => {
    for (const l of wrap(text, f, size, contentWidth)) line(l, size, f, color, 3);
  };

  line('Spatial Snapshot', 22, bold);
  line(report.planTitle, 11, font, MUTED, 2);
  line(`Generated ${report.generatedAt}`, 9, font, MUTED, 12);

  // Overall and band.
  const overall = report.overall === null ? '—' : report.overall.toFixed(1);
  page.drawText(overall, { x: MARGIN, y: y - 34, size: 34, font: bold, color: ACCENT });
  const overallWidth = bold.widthOfTextAtSize(overall, 34);
  page.drawText('/ 10', { x: MARGIN + overallWidth + 6, y: y - 30, size: 14, font, color: MUTED });
  const bandLabel = report.band ? SPATIAL_BAND_LABELS[report.band] : 'Not enough to score yet';
  page.drawText(bandLabel, { x: MARGIN + 160, y: y - 22, size: 14, font: bold, color: INK });
  y -= 44;
  paragraph('Estimated from the plan. Not a professional assessment.', 9, font, MUTED);
  y -= 8;

  if (report.pillars.length) {
    line('How it scores', 12, bold, INK, 4);
    for (const p of report.pillars) {
      const label = SPATIAL_PILLAR_LABELS[p.key];
      const value = (p.value ?? 0).toFixed(1);
      page.drawText(label, { x: MARGIN, y: y - 10, size: 10, font, color: INK });
      page.drawText(value, {
        x: A4.w - MARGIN - font.widthOfTextAtSize(value, 10),
        y: y - 10,
        size: 10,
        font: bold,
        color: ACCENT,
      });
      y -= 15;
    }
    y -= 6;
  }

  if (report.findings.length) {
    line('What stands out', 12, bold, INK, 4);
    for (const f of report.findings) paragraph(`• ${f.statement}`, 10, font, INK);
    y -= 6;
  }

  if (report.correction) {
    line('One thing to try', 12, bold, INK, 4);
    line(report.correction.title, 10, bold, INK, 2);
    paragraph(report.correction.detail, 10, font, MUTED);
    y -= 6;
  }

  paragraph(report.limitationsNote, 8, font, MUTED);

  return pdf.save();
}
