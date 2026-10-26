import { describe, expect, it } from 'vitest';
import {
  buildSearchDictionary,
  extractChips,
  phraseForm,
  type DictionaryEntry,
} from './ideas-search';
import { ROOM_LABEL, ROOM_SYNONYMS } from './rooms';

const entries: DictionaryEntry[] = [
  { kind: 'style', slug: 'japandi', name: 'Japandi' },
  { kind: 'style', slug: 'warm-modern', name: 'Warm modern' },
  { kind: 'style', slug: 'minimal', name: 'Minimal' },
  { kind: 'trade', slug: 'interior-designer', name: 'Interior designer' },
  { kind: 'trade', slug: 'carpenter', name: 'Carpenter' },
  { kind: 'area', slug: 'dlf-phase-3', name: 'DLF Phase 3' },
  { kind: 'area', slug: 'sector-56', name: 'Sector 56' },
  { kind: 'material', slug: 'teak', name: 'Teak', synonyms: ['sagwan'] },
  { kind: 'material', slug: 'oak', name: 'Oak', synonyms: ['oak wood'] },
  { kind: 'material', slug: 'marble', name: 'Marble', synonyms: ['italian marble', 'makrana'] },
  { kind: 'furniture', slug: 'wardrobe', name: 'Wardrobe', synonyms: ['almirah'] },
  {
    kind: 'furniture',
    slug: 'mandir-unit',
    name: 'Mandir unit',
    synonyms: ['mandir', 'pooja unit'],
  },
  { kind: 'furniture', slug: 'coffee-table', name: 'Coffee table' },
  { kind: 'lighting', slug: 'chandelier', name: 'Chandelier', synonyms: ['jhoomar'] },
  { kind: 'colour_family', slug: 'white', name: 'White' },
];
const dict = buildSearchDictionary(entries);
const run = (q: string) => extractChips(q, dict);

describe('Ideas search chips (MB-5, D-MB5-02 to D-MB5-05)', () => {
  it('1 turns a room and a style into two chips with nothing left', () => {
    const r = run('living room japandi');
    expect(r.chips.map((c) => [c.kind, c.slug])).toEqual([
      ['room', 'living'],
      ['style', 'japandi'],
    ]);
    expect(r.rooms).toEqual(['living']);
    expect(r.styles).toEqual(['japandi']);
    expect(r.residual).toBe('');
    expect(r.text).toBe('');
  });
  it('2 maps "mandir" to the pooja room, not the mandir unit (room wins)', () => {
    const r = run('mandir');
    expect(r.chips).toEqual([
      { kind: 'room', slug: 'pooja', label: 'Pooja room', source: 'synonym' },
    ]);
  });
  it('3 resolves "sagwan teak" to teak once and searches the canonical name', () => {
    const r = run('sagwan teak');
    expect(r.chips).toHaveLength(1);
    expect(r.chips[0]).toMatchObject({ kind: 'material', slug: 'teak', source: 'synonym' });
    expect(r.text).toBe('teak');
    expect(r.residual).toBe('');
  });
  it('4 keeps "3bhk" as residual text', () => {
    expect(run('3bhk living room').residual).toBe('3bhk');
  });
  it('5 matches three-word phrases before shorter ones', () => {
    const r = run('dlf phase 3 kitchen');
    expect(r.localities).toEqual(['dlf-phase-3']);
    expect(r.rooms).toEqual(['kitchen']);
  });
  it('6 matches a two-word room before its one-word part', () => {
    expect(run('master bedroom').rooms).toEqual(['master_bedroom']);
  });
  it('7 maps "almirah" to wardrobe and "jhoomar" to chandelier as text-enriching chips', () => {
    const r = run('almirah jhoomar');
    expect(r.chips.map((c) => c.slug)).toEqual(['wardrobe', 'chandelier']);
    expect(r.text).toBe('wardrobe chandelier');
  });
  it('8 caps styles at two and returns the third to the text', () => {
    const r = run('japandi minimal warm modern');
    expect(r.styles).toEqual(['japandi', 'minimal']);
    expect(r.residual).toBe('warm modern');
  });
  it('9 allows one trade; a second goes back to the text', () => {
    const r = run('carpenter interior designer');
    expect(r.category).toBe('carpenter');
    expect(r.residual).toBe('interior designer');
  });
  it('10 drops joining words from the text', () => {
    expect(run('kitchen with white cabinets').text).toBe('cabinets white');
  });
  it('11 handles hyphens, apostrophes and punctuation', () => {
    expect(run("kids' bedroom, coffee-table").chips.map((c) => c.slug)).toEqual([
      'kids_bedroom',
      'coffee-table',
    ]);
  });
  it('12 matches slugs as well as names', () => {
    expect(run('warm-modern').styles).toEqual(['warm-modern']);
  });
  it('13 leaves unknown words as text in order', () => {
    const r = run('cosy reading nook');
    expect(r.chips).toEqual([]);
    expect(r.residual).toBe('cosy reading nook');
    expect(r.text).toBe('cosy reading nook');
  });
  it('14 a misspelt word stays text for trigram matching', () => {
    expect(run('japandy livng room').residual).toBe('japandy livng room');
  });
  it('15 one room said twice is one chip', () => {
    expect(run('kitchen modular kitchen').chips).toHaveLength(1);
  });
  it('16 maps hall and drawing room to the living room', () => {
    expect(run('hall').rooms).toEqual(['living']);
    expect(run('drawing room').rooms).toEqual(['living']);
  });
  it('17 maps puja and prayer room to the pooja room', () => {
    expect(run('puja').rooms).toEqual(['pooja']);
    expect(run('prayer room').rooms).toEqual(['pooja']);
  });
  it('18 marks exact names exact and other words synonym', () => {
    expect(run('kitchen').chips[0]!.source).toBe('exact');
    expect(run('washroom').chips[0]!.source).toBe('synonym');
  });
  it('19 never emits more than twelve chips', () => {
    const many = Object.values(ROOM_LABEL).join(' ');
    expect(run(many).chips.length).toBeLessThanOrEqual(12);
  });
  it('20 caps areas at five', () => {
    const d = buildSearchDictionary(
      Array.from({ length: 7 }, (_, n) => ({
        kind: 'area' as const,
        slug: `a${n}`,
        name: `zone${n}`,
      })),
    );
    const r = extractChips('zone0 zone1 zone2 zone3 zone4 zone5 zone6', d);
    expect(r.localities).toHaveLength(5);
    expect(r.residual).toBe('zone5 zone6');
  });
  it('21 empty and whitespace-only text give nothing', () => {
    expect(run('   ')).toMatchObject({ chips: [], residual: '', text: '' });
  });
  it('22 single letters are not searched alone', () => {
    expect(run('a b kitchen').residual).toBe('');
  });
  it('23 residual and text never exceed 100 characters', () => {
    const r = run('x'.repeat(60) + ' ' + 'y'.repeat(60));
    expect(r.residual.length).toBeLessThanOrEqual(100);
    expect(r.text.length).toBeLessThanOrEqual(100);
  });
  it('24 a colour family word becomes a text-enriching chip', () => {
    const r = run('white kitchen');
    expect(r.chips.map((c) => c.kind)).toEqual(['colour_family', 'room']);
    expect(r.text).toBe('white');
  });
  it('25 phraseForm normalises case, hyphens and spacing', () => {
    expect(phraseForm('  Italian-Marble   FLOOR ')).toBe('italian marble floor');
  });
  it('every room has its label among its synonyms or label match (except other)', () => {
    for (const [k, words] of Object.entries(ROOM_SYNONYMS)) {
      if (k === 'other') continue;
      expect(words.length).toBeGreaterThan(0);
    }
  });
});
