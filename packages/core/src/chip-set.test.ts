import { describe, expect, it } from 'vitest';
import { chipSet } from './chip-set';
import {
  buildSearchDictionary,
  CHIP_KEY_MAX,
  chipKey,
  dictionaryChips,
  isChipKey,
  parseChipKey,
  SEARCH_CAPS,
  type ChipRef,
} from './ideas-search';

describe('chip keys (D-TC-61)', () => {
  it('formats and parses a key in a round trip', () => {
    const chips: ChipRef[] = [
      { kind: 'room', slug: 'master_bedroom' },
      { kind: 'style', slug: 'mid-century-modern' },
      { kind: 'colour_family', slug: 'beige' },
      { kind: 'area', slug: 'dlf-phase-1' },
    ];
    for (const c of chips) expect(parseChipKey(chipKey(c))).toEqual(c);
  });

  it('refuses phone numbers, emails, URLs, free text and unknown kinds', () => {
    for (const bad of [
      '9876543210',
      '+919876543210',
      'priya.mehta@example.com',
      'https://example.com/profile/priya',
      'I live at 14 Golf Course Road',
      'room:modern living room',
      'room:',
      ':living',
      'colour:beige',
      'Room:living',
      'room:Living',
      'room:living-',
      `style:${'a'.repeat(CHIP_KEY_MAX)}`,
    ]) {
      expect(isChipKey(bad), bad).toBe(false);
      expect(parseChipKey(bad), bad).toBeNull();
    }
  });
});

const room = (slug: string): ChipRef => ({ kind: 'room', slug });
const style = (slug: string): ChipRef => ({ kind: 'style', slug });

describe('chipSet (D-TC-61)', () => {
  it('adds in order and keeps a chip once', () => {
    let s = chipSet<ChipRef>([], { type: 'add', chip: style('modern') });
    s = chipSet(s, { type: 'add', chip: room('living') });
    s = chipSet(s, { type: 'add', chip: style('modern') });
    expect(s).toEqual([style('modern'), room('living')]);
  });

  it('applies the search caps per kind and overall', () => {
    let s: ChipRef[] = [];
    for (const slug of ['modern', 'japandi', 'boho'])
      s = chipSet(s, { type: 'add', chip: style(slug) });
    expect(s).toHaveLength(SEARCH_CAPS.styles);
    s = chipSet(s, { type: 'add', chip: { kind: 'trade', slug: 'interior-designer' } });
    s = chipSet(s, { type: 'add', chip: { kind: 'trade', slug: 'carpenter' } });
    expect(s.filter((c) => c.kind === 'trade')).toEqual([
      { kind: 'trade', slug: 'interior-designer' },
    ]);
    for (let i = 0; i < 20; i++)
      s = chipSet(s, { type: 'add', chip: { kind: 'furniture', slug: `f${i}` } });
    expect(s).toHaveLength(SEARCH_CAPS.chips);
  });

  it('removes one chip, clears all, and leaves the input untouched', () => {
    const start = [style('modern'), room('living'), room('kitchen')];
    const removed = chipSet(start, { type: 'remove', chip: room('living') });
    expect(removed).toEqual([style('modern'), room('kitchen')]);
    expect(start).toHaveLength(3);
    expect(chipSet(start, { type: 'clear' })).toEqual([]);
  });

  it('replaces the set with what the server interpreted, deduped and capped', () => {
    const labelled = { kind: 'room' as const, slug: 'pooja', label: 'Pooja room' };
    const s = chipSet([style('boho')], {
      type: 'from_interpreted',
      chips: [labelled, labelled, style('a'), style('b'), style('c')],
    });
    expect(s).toEqual([labelled, style('a'), style('b')]);
  });
});

describe('dictionaryChips (D-TC-61)', () => {
  it('lists every chip once by key with its canonical label', () => {
    const chips = dictionaryChips(
      buildSearchDictionary([
        { kind: 'style', slug: 'japandi', name: 'Japandi' },
        { kind: 'material', slug: 'teak', name: 'Teak', synonyms: ['sagwan'] },
      ]),
    );
    expect(chips.get('material:teak')).toEqual({
      kind: 'material',
      slug: 'teak',
      label: 'Teak',
      source: 'exact',
    });
    expect(chips.get('style:japandi')?.label).toBe('Japandi');
    expect(chips.get('room:pooja')).toEqual({
      kind: 'room',
      slug: 'pooja',
      label: 'Pooja room',
      source: 'exact',
    });
    expect(chips.has('style:boho')).toBe(false);
  });
});
