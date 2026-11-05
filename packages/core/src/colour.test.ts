import { describe, expect, it } from 'vitest';
import { deltaE, familyName, hexToLab, nearestFamily, type ColourFamily } from './colour';

// The boards palette cases (apps/api boards/palette.test.ts, MB-3-T08), moved unchanged (D-TC-69).
const families: ColourFamily[] = [
  { name: 'White', lab: hexToLab('#ffffff') },
  { name: 'Olive', lab: hexToLab('#6f7358') },
  { name: 'Terracotta red', lab: hexToLab('#b5543a') },
  { name: 'Blue', lab: hexToLab('#2f5d9e') },
];

describe('colour maths (D-TC-69)', () => {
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

  it('returns the nearest family itself, or null for an empty vocabulary', () => {
    const withIds = families.map((f, i) => ({ ...f, id: `t${i}` }));
    expect(nearestFamily(hexToLab('#b0503a'), withIds)?.id).toBe('t2');
    expect(nearestFamily(hexToLab('#b0503a'), [])).toBeNull();
  });
});
