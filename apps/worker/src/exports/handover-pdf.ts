import fontkit from '@pdf-lib/fontkit';
import { QUOTATION_UNIT_LABEL, type HandoverResult, type ProTool } from '@tatva/contracts';
import type { HandoverRecord } from '@tatva/db';
import { tokens } from '@tatva/tokens';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { wrap, type PdfFonts } from './board-pdf';

/**
 * Scenario 2 W4.02: the handover pack as an A4 PDF (`project-export` on the `exports` queue). Pure: the
 * job hands in the handover record read by `@tatva/db` `loadHandoverRecord`, the same read the API
 * summary uses, so the pack and the screen agree. Prints the cover, the line check by room, the
 * outstanding items, the approvals with names and dates, the documents sent, the snags (text only),
 * the milestones with their date history and the care notes. No amount is printed. Every page carries
 * the fixed no-money line; the last page carries the counsel placeholder (F-PR-3), as the board PDF.
 */

export interface HandoverPdfInput {
  record: HandoverRecord;
  /** "4 Dec 2026", the day the pack was made. */
  date: string;
  /** Formats an ISO instant or a `YYYY-MM-DD` date as "4 Dec 2026". */
  day: (isoOrDate: string) => string;
}

export interface HandoverPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Every string drawn, in order (the fonts are subset, so tests read this). */
  texts: string[];
  /** How many pages the no-money line was drawn on (every page). */
  noMoneyPages: number;
}

export const HANDOVER_COUNSEL_PLACEHOLDER =
  '[COUNSEL F-PR-3: handover pack footer and the no-money wording]';

const A4: [number, number] = [595, 842];
const MARGIN = 40;
const FOOTER = 46;
const C = tokens.color;
const hex = (h: string) => {
  const v = h.replace('#', '');
  return rgb(
    parseInt(v.slice(0, 2), 16) / 255,
    parseInt(v.slice(2, 4), 16) / 255,
    parseInt(v.slice(4, 6), 16) / 255,
  );
};

const RESULT: Record<HandoverResult, string> = {
  as_agreed: 'As agreed',
  changed: 'Changed',
  not_done: 'Not done',
};
const DOCUMENT: Record<ProTool, string> = {
  client_brief: 'Client brief',
  quotation: 'Quotation',
  client_update: 'Client update',
};
const OUTSTANDING: Record<string, string> = {
  line_unchecked: 'Line not checked yet',
  line_not_done: 'Line not done',
  issue_open: 'Snag or issue not accepted',
  milestone_open: 'Milestone not confirmed',
};
const words = (s: string) => s.replace(/_/g, ' ');
const qty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

export async function renderHandoverPdf(
  input: HandoverPdfInput,
  fonts: PdfFonts,
): Promise<HandoverPdfResult> {
  const texts: string[] = [];
  const { record: r, day } = input;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${r.title}, handover pack`);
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
    y -= 10;
    text(s, plexMedium, 13);
    y -= 2;
  };
  const none = (s = 'None.') => text(s, plex, 10, ink3);

  // Cover
  text(r.title.toUpperCase(), plexMedium, 10, ink3);
  y -= 4;
  text('Handover pack', spectral, 26);
  y -= 4;
  text(`Between ${r.homeowner_name} and ${r.professional_name}.`, plex, 11);
  if (r.accepted_estimate_version !== null)
    text(
      `Estimate version ${r.accepted_estimate_version} is the one agreed${r.accepted_at ? ` (last agreed on ${day(r.accepted_at)})` : ''}.`,
      plex,
      10,
      ink3,
    );
  if (r.requested_at) text(`Handover requested on ${day(r.requested_at)}.`, plex, 10, ink3);
  if (r.closed_at) text(`Closed on ${day(r.closed_at)}.`, plex, 10, ink3);
  text(`Made on ${input.date}.`, plex, 10, ink3);
  text(
    r.ready
      ? 'Nothing is outstanding.'
      : `${r.outstanding_count} ${r.outstanding_count === 1 ? 'item is' : 'items are'} outstanding (listed below).`,
    plexMedium,
    10,
  );

  // Line check
  heading(`Line check (${r.checked_count} of ${r.line_count} checked)`);
  if (r.rooms.length === 0) none('No lines.');
  for (const room of r.rooms) {
    text(room.room ?? 'Not in a room', plexMedium, 10, ink3);
    for (const l of room.lines) {
      const result = l.result ? RESULT[l.result] : 'Not checked yet';
      const changed = l.changed_in_version ? `, changed in version ${l.changed_in_version}` : '';
      text(
        `${l.line_no}. ${l.label}: ${qty(l.quantity)} ${QUOTATION_UNIT_LABEL[l.unit]}. ${result}${changed}.`,
        plex,
        10,
        ink,
        8,
      );
      if (l.note) text(`Note: ${l.note}`, plex, 9, ink3, 20);
    }
  }

  heading('Outstanding items');
  if (r.outstanding.length === 0) none();
  for (const o of r.outstanding)
    text(
      `${OUTSTANDING[o.kind] ?? words(o.kind)}: ${o.title}${o.status && o.kind !== 'line_not_done' ? ` (${words(o.status)})` : ''}`,
      plex,
      10,
    );

  heading('Approvals');
  if (r.approvals.length === 0) none();
  for (const a of r.approvals) {
    const what =
      a.subject === 'estimate'
        ? `Estimate version ${a.version}`
        : `Milestone "${a.milestone_title ?? 'milestone'}"`;
    text(
      `${what}: ${words(a.decision)} by ${a.approver_name} (${a.approver_role}) on ${day(a.decided_at)}.`,
      plex,
      10,
    );
  }

  heading('Documents shared');
  if (r.documents.length === 0) none();
  for (const d of r.documents)
    text(
      `${DOCUMENT[d.kind]} "${d.title}", version ${d.version}, sent on ${day(d.sent_at)}.`,
      plex,
      10,
    );

  heading('Snags and issues');
  if (r.issues.length === 0) none();
  for (const i of r.issues)
    text(
      `${i.title}: ${words(i.status)}, ${i.severity}${i.accepted_at ? `, accepted on ${day(i.accepted_at)}` : ''}.`,
      plex,
      10,
    );

  heading('Milestones');
  if (r.milestones.length === 0) none();
  for (const m of r.milestones) {
    text(
      `${m.title}: ${words(m.status)}. Planned for ${day(m.planned_date)}, due ${day(m.due_date)}${m.confirmed_at ? `, confirmed on ${day(m.confirmed_at)}` : ''}.`,
      plex,
      10,
    );
    if (m.moves > 0) {
      text(`Moved ${m.moves} ${m.moves === 1 ? 'time' : 'times'}:`, plex, 9, ink3, 12);
      for (const c of m.date_changes)
        text(
          `${day(c.from_date)} to ${day(c.to_date)}, on ${day(c.created_at)}.`,
          plex,
          9,
          ink3,
          20,
        );
    }
  }

  heading('Care and warranty notes');
  if (r.handover_note) text(r.handover_note, plex, 10);
  else none('None written.');

  const footer = `${r.title} · Handover pack · Made on Tatva · ${input.date}`;
  const pages = pdf.getPages();
  let noMoneyPages = 0;
  pages.forEach((p, i) => {
    let fy = MARGIN + FOOTER - 18;
    const draw = (s: string, size: number, font: PDFFont) => {
      for (const part of wrap(s, font, size, width)) {
        texts.push(part);
        p.drawText(part, { x: MARGIN, y: fy, size, font, color: ink3 });
        fy -= size + 2;
      }
    };
    draw(r.no_money_line, 8, plexMedium);
    noMoneyPages += 1;
    draw(`${footer} · Page ${i + 1} of ${pages.length}`, 7, plex);
    if (i === pages.length - 1) draw(HANDOVER_COUNSEL_PLACEHOLDER, 7, plex);
  });
  const bytes = await pdf.save();
  return { bytes, pageCount: pages.length, texts, noMoneyPages };
}
