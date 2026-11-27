import { describe, expect, it } from 'vitest';
import { isOutsidePage } from './canvas';
import {
  composeMoodboardCanvas,
  MATERIAL_CARDS,
  materialNote,
  paletteRoles,
  paletteWhy,
  temperatureOf,
} from './design-knowledge';

// The palette the founder's phone got on 26 Nov (staging run, "Living room moodboard").
const FOUNDER = [
  { hex: '#C9A9B0', name: 'Dusty Rose' },
  { hex: '#E8E6E1', name: 'Soft Limestone' },
  { hex: '#B8A58F', name: 'Warm Sand' },
  { hex: '#6B5D52', name: 'Umber Brown' },
];

describe('T2-2 palette roles', () => {
  it('gives the lightest calm colour the walls and a stand-out colour the accent', () => {
    const r = paletteRoles(FOUNDER);
    expect(r.find((c) => c.name === 'Soft Limestone')?.role).toBe('main');
    expect(r.filter((c) => c.role === 'main')).toHaveLength(1);
    expect(r.filter((c) => c.role === 'accent')).toHaveLength(1);
    expect(r.filter((c) => c.role === 'secondary')).toHaveLength(1);
    for (const c of r) expect(c.label.length).toBeLessThanOrEqual(30);
  });

  it('uses the darkest colour as the accent when nothing is colourful', () => {
    const greys = [
      { hex: '#F4F4F2', name: 'White' },
      { hex: '#BDBDBA', name: 'Grey' },
      { hex: '#2A2A2A', name: 'Charcoal' },
    ];
    expect(paletteRoles(greys).find((c) => c.name === 'Charcoal')?.role).toBe('accent');
  });

  it('never names the same colour twice in the why line', () => {
    const why = paletteWhy([
      { hex: '#ffffff', name: 'white' },
      { hex: '#f2efe9', name: 'white' },
      { hex: '#c8b59a', name: 'beige' },
    ]);
    expect(why).toContain('White on the walls');
    expect(why.match(/White/g)).toHaveLength(1);
    expect(why).toContain('Beige');
  });

  it('reads temperature', () => {
    expect(temperatureOf('#C9603A')).toBe('warm');
    expect(temperatureOf('#3A6EA5')).toBe('cool');
    expect(temperatureOf('#808080')).toBe('neutral');
  });

  it('explains the palette in one note within the note limit, with "about" on the split', () => {
    const why = paletteWhy(FOUNDER);
    expect(why.startsWith('Why this palette:')).toBe(true);
    expect(why).toContain('Soft Limestone on the walls');
    expect(why).toContain('about 60, 30 and 10');
    expect(why.length).toBeLessThanOrEqual(500);
    expect(why).not.toMatch(/—/);
  });
});

describe('T2-2 material cards', () => {
  it('covers every material tag in the taxonomy with a local option and a band, no rupees', () => {
    for (const slug of [
      'birch',
      'linen',
      'wool',
      'ceramic',
      'iron',
      'brass',
      'cane',
      'concrete',
      'granite',
      'laminate',
      'marble',
      'oak',
      'teak',
      'terracotta',
      'terrazzo',
      'veneer',
      'walnut',
    ]) {
      const note = materialNote(slug, slug);
      expect(MATERIAL_CARDS[slug]).toBeDefined();
      expect(note).toMatch(/^[A-Z][a-z]+( [a-z]+)?, [^:]+: /);
      expect(note).toContain('Local: ');
      expect(note).toMatch(/(Economy|Mid|Premium) budget\.$/);
      expect(note).not.toMatch(/₹|Rs\.?\s?\d|INR/);
      expect(note.length).toBeLessThanOrEqual(500);
      expect(note).not.toMatch(/—/);
    }
  });

  it('falls back for an unknown material', () => {
    expect(materialNote('bakelite', 'Bakelite')).toMatch(/^Bakelite: /);
  });
});

describe('T2-2 composed canvas', () => {
  const swatches = FOUNDER.map((c, i) => ({ itemId: `s${i}`, ...c }));
  const notes = [
    { itemId: 'n0', text: paletteWhy(FOUNDER), section: 'palette' as const },
    { itemId: 'n1', text: materialNote('oak', 'Oak'), section: 'material' as const },
    { itemId: 'n2', text: materialNote('cane', 'Cane'), section: 'material' as const },
    { itemId: 'n3', text: materialNote('terracotta', 'Terracotta'), section: 'material' as const },
    {
      itemId: 'n4',
      text: 'Furniture direction: low sofa, cane chair. Warm and calm.',
      section: 'direction' as const,
    },
  ];
  const doc = composeMoodboardCanvas({ title: 'Living room moodboard', swatches, notes });

  it('places every item once, on the page, with valid ids and labels', () => {
    const items = doc.placements.filter((p) => p.kind === 'item');
    expect(items.map((p) => (p.kind === 'item' ? p.item_id : '')).sort()).toEqual(
      ['n0', 'n1', 'n2', 'n3', 'n4', 's0', 's1', 's2', 's3'].sort(),
    );
    const ids = doc.placements.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of doc.placements) {
      expect(p.id).toMatch(/^p_[0-9a-z]{10}$/);
      expect(isOutsidePage(p, doc.orientation)).toBe(false);
      expect(p.y + p.h).toBeLessThanOrEqual(842);
      if (p.kind === 'label') {
        expect(p.text.length).toBeGreaterThan(0);
        expect(p.text.length).toBeLessThanOrEqual(80);
        if (p.size === 'eyebrow') expect(p.font).toBe('plex');
      }
    }
    expect(doc.orientation).toBe('portrait');
  });

  it('palette labels stay inside their own cell (no overprint), six colours too', () => {
    const six = [
      ...FOUNDER,
      { hex: '#3F5A4A', name: 'Deep Green' },
      { hex: '#D9C3A0', name: 'Jute' },
    ];
    const d = composeMoodboardCanvas({
      title: 'T',
      swatches: six.map((c, i) => ({ itemId: `s${i}`, ...c })),
      notes: [],
    });
    const roles = d.placements
      .filter((p) => p.kind === 'label' && p.size === 'caption')
      .sort((a, b) => a.x - b.x);
    expect(roles).toHaveLength(6);
    for (let i = 1; i < roles.length; i++)
      expect(roles[i - 1]!.x + roles[i - 1]!.w).toBeLessThanOrEqual(roles[i]!.x);
    for (const p of d.placements) if (p.kind === 'label') expect(p.font).toBe('plex');
  });

  it('is stable for the same items (the same ids on every open)', () => {
    const again = composeMoodboardCanvas({ title: 'Living room moodboard', swatches, notes });
    expect(again).toEqual(doc);
  });

  it('puts the swatches in one row and three materials in three columns', () => {
    const sw = doc.placements.filter((p) => p.kind === 'item' && p.item_id.startsWith('s'));
    expect(new Set(sw.map((p) => p.y)).size).toBe(1);
    const mats = doc.placements.filter(
      (p) => p.kind === 'item' && ['n1', 'n2', 'n3'].includes(p.item_id),
    );
    expect(new Set(mats.map((p) => p.x)).size).toBe(3);
  });

  it('fits the staging board of 26 Nov: five colours, four materials and the direction', () => {
    const five = [
      { hex: '#e8dcc8', name: 'Warm Linen' },
      { hex: '#c9a77c', name: 'Pale Oak' },
      { hex: '#b5694a', name: 'Soft Terracotta' },
      { hex: '#7d8467', name: 'Muted Sage' },
      { hex: '#f4ead5', name: 'Evening Cream' },
    ];
    const live = composeMoodboardCanvas({
      title: 'Living room moodboard',
      swatches: five.map((c, i) => ({ itemId: `s${i}`, ...c })),
      notes: [
        { itemId: 'p', text: paletteWhy(five), section: 'palette' },
        ...['oak', 'cane', 'terracotta', 'brass'].map((m, i) => ({
          itemId: `m${i}`,
          text: materialNote(m, m),
          section: 'material' as const,
        })),
        {
          itemId: 'd',
          text: 'Furniture direction: Sofa, Coffee table, Side table, Armchair. Warm, calm living room of oak and cane, built around the existing sofa, with soft light tones for brighter evenings.',
          section: 'direction',
        },
      ],
    });
    const items = live.placements.filter((p) => p.kind === 'item');
    expect(items).toHaveLength(11);
    for (const p of live.placements) expect(p.y + p.h).toBeLessThanOrEqual(842 - 24);
  });

  it('never hangs a note off the page, even with six colours and five materials', () => {
    const six = [
      ...FOUNDER,
      { hex: '#3F5A4A', name: 'Deep Green' },
      { hex: '#D9C3A0', name: 'Jute' },
    ];
    const big = composeMoodboardCanvas({
      title: 'A long room moodboard title that is quite long',
      swatches: six.map((c, i) => ({ itemId: `s${i}`, ...c })),
      notes: [
        { itemId: 'n0', text: paletteWhy(six), section: 'palette' },
        ...['oak', 'cane', 'brass', 'marble', 'terrazzo'].map((m, i) => ({
          itemId: `m${i}`,
          text: materialNote(m, m),
          section: 'material' as const,
        })),
        {
          itemId: 'd',
          text: 'Furniture direction: low sofa, cane chair, jute rug. ' + 'x'.repeat(140),
          section: 'direction',
        },
      ],
    });
    for (const p of big.placements) expect(p.y + p.h).toBeLessThanOrEqual(842 - 24);
    expect(big.placements.filter((p) => p.kind === 'item').length).toBeGreaterThanOrEqual(10);
  });
});
