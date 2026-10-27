import { describe, expect, it } from 'vitest';
import { buildPalette, deltaE, familyName, hexToLab, type ColourFamily } from './palette';

const families: ColourFamily[] = [
  { name: 'White', lab: hexToLab('#ffffff') },
  { name: 'Olive', lab: hexToLab('#6f7358') },
  { name: 'Terracotta red', lab: hexToLab('#b5543a') },
  { name: 'Blue', lab: hexToLab('#2f5d9e') },
];

describe('board palette (MB-3-T08)', () => {
  it('converts sRGB to CIELAB', () => {
    const [l, a, b] = hexToLab('#ffffff');
    expect(l).toBeCloseTo(100, 0);
    expect(Math.abs(a)).toBeLessThan(0.5);
    expect(Math.abs(b)).toBeLessThan(0.5);
    expect(deltaE(hexToLab('#000000'), hexToLab('#ffffff'))).toBeCloseTo(100, 0);
  });

  it('names a colour after the nearest family', () => {
    expect(familyName(hexToLab('#717559'), families)).toBe('Olive');
    expect(familyName(hexToLab('#fafafa'), families)).toBe('White');
    expect(familyName(hexToLab('#fafafa'), [])).toBe('Colour');
  });

  it('puts the owner swatches first, then image colours by total weight', () => {
    const palette = buildPalette({
      swatches: [{ hex: '#2f5d9e', name: 'Indigo wall' }],
      imageColours: [
        [
          { hex: '#b5543a', weight: 0.2 },
          { hex: '#ffffff', weight: 0.5 },
        ],
        [{ hex: '#b5543a', weight: 0.4 }],
      ],
      families,
      max: 8,
      mergeDistance: 12,
    });
    expect(palette).toEqual([
      { hex: '#2f5d9e', name: 'Indigo wall' },
      { hex: '#b5543a', name: 'Terracotta red' },
      { hex: '#ffffff', name: 'White' },
    ]);
  });

  it('merges near colours and keeps the heavier hex', () => {
    const palette = buildPalette({
      swatches: [],
      imageColours: [[{ hex: '#6f7358', weight: 0.1 }], [{ hex: '#717559', weight: 0.6 }]],
      families,
      max: 8,
      mergeDistance: 12,
    });
    expect(palette).toEqual([{ hex: '#717559', name: 'Olive' }]);
  });

  it('caps the strip and returns nothing for an empty board', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      hex: `#${(i * 20).toString(16).padStart(2, '0')}${(255 - i * 20).toString(16).padStart(2, '0')}40`,
      weight: 1 - i / 20,
    }));
    expect(
      buildPalette({ swatches: [], imageColours: [many], families, max: 8, mergeDistance: 1 }),
    ).toHaveLength(8);
    expect(
      buildPalette({ swatches: [], imageColours: [], families, max: 8, mergeDistance: 12 }),
    ).toEqual([]);
  });

  it('ignores malformed and weightless colours', () => {
    expect(
      buildPalette({
        swatches: [{ hex: 'red', name: 'Red' }],
        imageColours: [
          [
            { hex: '#zzzzzz', weight: 1 },
            { hex: '#ffffff', weight: 0 },
          ],
        ],
        families,
        max: 8,
        mergeDistance: 12,
      }),
    ).toEqual([]);
  });
});
