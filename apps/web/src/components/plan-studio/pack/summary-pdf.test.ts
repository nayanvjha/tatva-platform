import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHECKS_SCREENING_LINE } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { SUMMARY_COPY } from './copy';
import { pdfText } from './pdf-text';
import { packSummary, summaryText } from './summary';
import { printableText, summaryPdf, wrapText } from './summary-pdf';
import { MONEY, onePlan, someRequirements, threePlan } from './test-plans';

const DATE = '16 November 2026';
const fontFile = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../../../../public/fonts/${name}`, import.meta.url))),
  );

const HEADINGS = [
  SUMMARY_COPY.asked,
  SUMMARY_COPY.design,
  SUMMARY_COPY.rooms,
  SUMMARY_COPY.checks,
  SUMMARY_COPY.vastu,
  SUMMARY_COPY.architect,
];

function inOrder(text: string, parts: readonly string[]) {
  let at = -1;
  for (const p of parts) {
    const i = text.indexOf(p, at + 1);
    expect(i, `"${p}" after position ${at}`).toBeGreaterThan(at);
    at = i;
  }
}

describe('the summary (BF-160 item 5)', () => {
  it('has the title and the six sections in order, with the screening line', () => {
    const s = packSummary({
      plan: onePlan(),
      requirements: someRequirements(),
      units: 'imperial',
      date: DATE,
    });
    expect(s.sections.map((x) => x.heading)).toEqual(HEADINGS);
    const text = summaryText(s);
    inOrder(text, ['Our house', 'Home plan summary', DATE, 'Made with Tatva Plan Studio']);
    expect(text).toContain(CHECKS_SCREENING_LINE);
    expect(text).toContain(SUMMARY_COPY.architect_line);
  });

  it('lists what was asked with its source words, and leaves out the budget', () => {
    const s = packSummary({
      plan: onePlan(),
      requirements: someRequirements(),
      units: 'imperial',
      date: DATE,
    });
    const asked = s.sections[0]!;
    const notes = asked.lines.map((l) => l.note ?? '');
    expect(notes.some((n) => n.startsWith('You said'))).toBe(true);
    expect(notes).toContain('Tatva assumed');
    expect(notes).toContain('Not known yet');
    expect(asked.lines.map((l) => l.text).join('\n')).not.toMatch(/budget/i);
  });

  it('says "Not recorded" without requirements and "Not known yet" for unknown north', () => {
    const s = packSummary({ plan: onePlan(), requirements: null, units: 'metric', date: DATE });
    expect(s.sections[0]!.lines).toEqual([{ text: 'Not recorded' }]);
    const vastu = s.sections[4]!.lines.map((l) => l.text);
    expect(vastu).toContain('North: Not known yet');
    expect(vastu).toContain(SUMMARY_COPY.vastu_not_asked);
  });

  it('gives every room with its floor, size in the person units and area, guesses marked', () => {
    const s = packSummary({ plan: threePlan(), requirements: null, units: 'metric', date: DATE });
    const rooms = s.sections[2]!.lines.map((l) => l.text);
    expect(rooms).toContain('Living, Ground floor: 3.9 m x 4.9 m, 19 m²');
    expect(rooms.some((r) => r.startsWith('Kitchen, First floor: '))).toBe(true);
    const feet = packSummary({
      plan: onePlan(),
      requirements: null,
      units: 'imperial',
      date: DATE,
    });
    expect(feet.sections[2]!.lines[0]!.text).toMatch(/^Living, Ground floor: \d+ ft.* sq ft$/);
  });

  it('names the chosen design with its strength', () => {
    const s = packSummary({
      plan: onePlan(),
      requirements: null,
      units: 'imperial',
      date: DATE,
      chosen: { name: 'Design B', strength: 'Biggest living room: 14 ft x 16 ft' },
    });
    expect(s.sections[1]!.lines[0]!.text).toBe('Design B: Biggest living room: 14 ft x 16 ft');
    expect(s.sections[1]!.lines.map((l) => l.text)).toContain('Floors: 1 floor');
  });

  it('never holds a cost figure', () => {
    for (const plan of [onePlan(), threePlan()]) {
      const text = summaryText(
        packSummary({ plan, requirements: someRequirements(), units: 'imperial', date: DATE }),
      );
      expect(text).not.toMatch(MONEY);
    }
  });
});

describe('summaryPdf', () => {
  it('writes A4 pages whose text holds the sections in order (standard font)', async () => {
    const s = packSummary({ plan: threePlan(), requirements: null, units: 'metric', date: DATE });
    const pdf = await summaryPdf(s);
    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    const text = (await pdfText(pdf.bytes)).replace(/\s+/g, ' ');
    inOrder(text, [
      'Our house',
      'Home plan summary',
      DATE,
      'Made with Tatva Plan Studio',
      ...HEADINGS,
    ]);
    expect(text).toContain(CHECKS_SCREENING_LINE);
    expect(text).toContain('North: Not known yet');
    expect(text).not.toMatch(MONEY);
  });

  it('embeds IBM Plex Sans and replaces characters it cannot draw with "?"', async () => {
    const plan = { ...onePlan('घर Sharma home') };
    const s = packSummary({ plan, requirements: null, units: 'metric', date: DATE });
    const pdf = await summaryPdf(s, {
      regular: fontFile('pack/IBMPlexSans-400.ttf'),
      medium: fontFile('pack/IBMPlexSans-500.ttf'),
    });
    expect(pdf.replacedCharacters).toBe(true);
    const text = await pdfText(pdf.bytes);
    expect(text).toContain('?? Sharma home');
    expect(text.replace(/\s+/g, ' ')).toContain('Home plan summary');
  });
});

describe('text helpers', () => {
  it('replaces unknown characters and wraps long lines', () => {
    expect(printableText('a\tbघ', new Set([97, 98, 32]))).toBe('a b?');
    const lines = wrapText('one two three four', 9, (s) => s.length);
    expect(lines).toEqual(['one two', 'three', 'four']);
    expect(wrapText('abcdefghijkl', 5, (s) => s.length)).toEqual(['abcde', 'fghij', 'kl']);
  });
});
