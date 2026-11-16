import { tokens } from '@tatva/tokens';
import { SUMMARY_COPY, fillCopy } from './copy';
import type { PackSummary } from './summary';

/**
 * BF-160 item 5 (D-BF-1601, REVIEW): the summary as an A4 PDF, written in the browser with
 * `pdf-lib` 1.17.1 (the worker's pinned version), loaded only when a pack is made, so the editor's
 * first load does not grow. With `fonts` it embeds IBM Plex Sans 400 and 500, the same TTF files
 * the worker's drawing sheets embed (copied to `/fonts/pack/`, OFL 1.1; the web's own WOFF2 files
 * cannot be subset by fontkit), through `@pdf-lib/fontkit` 1.1.1, again the worker's version.
 * Without fonts (offline, a font that fails, or a test)
 * it falls back to the PDF standard Helvetica. Either way a character the font cannot draw (for
 * example Hindi, which neither Plex file holds) is replaced with "?" and nothing is logged.
 */

export interface SummaryFonts {
  regular: Uint8Array;
  medium: Uint8Array;
}

export interface SummaryPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  /** True when a character could not be drawn and was replaced with "?". */
  replacedCharacters: boolean;
}

/** ISO 216 A4 portrait in points. */
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 56;
const WIDTH = PAGE_W - MARGIN * 2;

/** Token colours: `ink-1` text, `ink-3` notes, `brand` the rule under the title. */
function hex(value: string): [number, number, number] {
  const h = value.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Replaces characters `chars` does not hold with "?" (tabs and new lines become spaces). */
export function printableText(text: string, chars: ReadonlySet<number>): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n' || ch === '\t') out += ' ';
    else out += chars.has(cp) ? ch : '?';
  }
  return out;
}

/** Splits `text` into lines no wider than `max` (a word longer than a line is cut). */
export function wrapText(text: string, max: number, width: (s: string) => number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (width(next) <= max) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    let rest = word;
    while (width(rest) > max && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && width(rest.slice(0, cut)) > max) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function summaryPdf(
  summary: PackSummary,
  fonts: SummaryFonts | null = null,
): Promise<SummaryPdfResult> {
  const lib = await import('pdf-lib');
  const pdf = await lib.PDFDocument.create();
  pdf.setTitle(`${summary.title}: ${summary.kicker}`);
  pdf.setCreator(summary.made_with);
  pdf.setProducer(summary.made_with);
  let regular;
  let medium;
  if (fonts) {
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    pdf.registerFontkit(fontkit);
    regular = await pdf.embedFont(fonts.regular, { subset: true });
    medium = await pdf.embedFont(fonts.medium, { subset: true });
  } else {
    regular = await pdf.embedFont(lib.StandardFonts.Helvetica);
    medium = await pdf.embedFont(lib.StandardFonts.HelveticaBold);
  }
  const chars = new Set(regular.getCharacterSet());
  const mediumChars = new Set(medium.getCharacterSet());
  let replaced = false;
  const printable = (s: string, set: ReadonlySet<number>) => {
    const t = printableText(s, set);
    if (t !== s.replace(/[\n\t]/g, ' ')) replaced = true;
    return t;
  };

  // pdf-lib's colour maker, from the token values (never a typed colour).
  const colour = lib.rgb;
  const ink = colour(...hex(tokens.color['ink-1']));
  const soft = colour(...hex(tokens.color['ink-3']));
  const brand = colour(...hex(tokens.color.brand));

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const ensure = (h: number) => {
    if (y - h >= MARGIN + 24) return;
    page = pdf.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  const write = (
    text: string,
    opts: { size: number; bold?: boolean; color?: typeof ink; indent?: number; after?: number },
  ) => {
    const font = opts.bold ? medium : regular;
    const set = opts.bold ? mediumChars : chars;
    const indent = opts.indent ?? 0;
    const lead = opts.size * 1.35;
    for (const line of wrapText(printable(text, set), WIDTH - indent, (s) =>
      font.widthOfTextAtSize(s, opts.size),
    )) {
      ensure(lead);
      y -= lead;
      page.drawText(line, {
        x: MARGIN + indent,
        y,
        size: opts.size,
        font,
        color: opts.color ?? ink,
      });
    }
    y -= opts.after ?? 0;
  };

  // 1. Title.
  write(summary.title, { size: 20, bold: true, after: 2 });
  write(summary.kicker, { size: 13, after: 2 });
  write(summary.date, { size: 10, color: soft });
  write(summary.made_with, { size: 10, color: soft, after: 8 });
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: MARGIN + WIDTH, y },
    thickness: 1,
    color: brand,
  });
  y -= 10;

  // 2 to 7. The sections, in order.
  for (const section of summary.sections) {
    ensure(40);
    y -= 8;
    write(section.heading, { size: 13, bold: true, after: 4 });
    for (const line of section.lines) {
      write(line.text, { size: 10.5, indent: 8 });
      if (line.note) write(line.note, { size: 9, color: soft, indent: 16 });
      y -= 3;
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const text = fillCopy(SUMMARY_COPY.page, { n: String(i + 1), total: String(pages.length) });
    p.drawText(printable(`${summary.title}. ${text}`, chars), {
      x: MARGIN,
      y: MARGIN - 20,
      size: 8,
      font: regular,
      color: soft,
    });
  });

  const bytes = await pdf.save({ useObjectStreams: false });
  return { bytes, pageCount: pages.length, replacedCharacters: replaced };
}
