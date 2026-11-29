import { describe, expect, it } from 'vitest';
import {
  arrangeOps,
  buildPalette,
  colourDistance,
  colourWord,
  NEAR_DISTANCE,
  presetBoxes,
  productLabel,
  sizeLine,
} from './interior';
import type { SceneElement } from './index';

describe('palette builder', () => {
  it('sorts by weight, drops near duplicates, names every chip, and keeps 3 to 7', () => {
    const p = buildPalette([
      { hex: '#a3b18a', weight: 0.4, name: 'Sage' },
      { hex: '#a5b38c', weight: 0.3 },
      { hex: '#f2efe8', weight: 0.2 },
      { hex: '#3a3530', weight: 0.1 },
    ]);
    expect(p).toEqual([
      { hex: '#a3b18a', name: 'Sage' },
      { hex: '#f2efe8', name: 'White' },
      { hex: '#3a3530', name: 'Deep grey' },
    ]);
    expect(colourDistance('#a3b18a', '#a5b38c')).toBeLessThan(NEAR_DISTANCE);
    expect(buildPalette([{ hex: '#000000' }, { hex: '#010101' }])).toBeNull();
    const many = Array.from({ length: 10 }, (_, i) => ({
      hex: `#${(i * 28).toString(16).padStart(2, '0')}0000`,
      weight: 1 - i / 20,
    }));
    expect(buildPalette(many)!.length).toBe(7);
    expect(colourWord('#1b4d1e')).toBe('Deep green');
  });
});

describe('arrangement presets', () => {
  const frame = { w: 1000, h: 600 };
  it('grid, hero plus four, triptych fit inside the margin', () => {
    for (const preset of ['grid', 'hero_four', 'triptych'] as const) {
      for (const b of presetBoxes(preset, frame, 5)) {
        expect(b.x).toBeGreaterThanOrEqual(24);
        expect(b.y).toBeGreaterThanOrEqual(24);
        expect(b.x + b.w).toBeLessThanOrEqual(976.001);
        expect(b.y + b.h).toBeLessThanOrEqual(576.001);
      }
    }
    expect(presetBoxes('triptych', frame, 5)).toHaveLength(3);
    expect(presetBoxes('hero_four', frame, 5)[0]!.w).toBeGreaterThan(
      presetBoxes('hero_four', frame, 5)[1]!.w,
    );
  });

  it('makes one update op per child it places', () => {
    const el = (id: string): SceneElement => ({
      id,
      type: 'image',
      parent_id: 'f',
      z: 1,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      rotation: 5,
      props: {},
      locked: false,
      version: 1,
    });
    const ops = arrangeOps(
      { ...el('f'), type: 'frame', w: 1000, h: 600, parent_id: null },
      [el('a'), el('b')],
      'grid',
    );
    expect(ops).toHaveLength(2);
    expect(ops[0]!.fields.rotation).toBe(0);
  });
});

describe('product cards', () => {
  it('a design card shows its match label; a catalogue card none; sizes carry their state', () => {
    expect(productLabel({ from: 'design', match: 'similar' })).toBe('Similar product');
    expect(productLabel({ from: 'catalogue', match: 'exact' })).toBeNull();
    expect(
      sizeLine({
        width_mm: 1800,
        depth_mm: 900,
        height_mm: 750,
        size_provenance: 'manufacturer_confirmed',
      }),
    ).toBe('180 x 90 x 75 cm · From the maker');
    expect(
      sizeLine({
        width_mm: 1800,
        depth_mm: 900,
        height_mm: null,
        size_provenance: 'demo_template',
      }),
    ).toBe('180 x 90 cm · Estimated');
    expect(
      sizeLine({ width_mm: null, depth_mm: 900, height_mm: null, size_provenance: null }),
    ).toBeNull();
  });
});
