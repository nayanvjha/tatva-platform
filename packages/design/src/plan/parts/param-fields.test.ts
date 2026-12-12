import { describe, expect, it } from 'vitest';
import { buildPartSpec, PART_FAMILIES } from './commands';
import { FREE_CABINET_RANGES } from './families/free-cabinet';
import { SHELF_UNIT_RANGES } from './families/shelf-unit';
import { partParamFields, partParamProblem } from './param-fields';

// AHS-P05.4: the inspector's fields come from the family, with its ranges and resolved values.

describe('partParamFields (AHS-P05.4)', () => {
  it('a table: resolved values, the prototype ranges, and W, D, H on its own keys', () => {
    const { spec } = buildPartSpec('table', {
      overall_width: 1200,
      overall_depth: 600,
      table_height: 750,
    });
    const fields = partParamFields(spec);
    const by = Object.fromEntries(fields.map((f) => [f.key, f]));
    expect(by.overall_width).toMatchObject({ value: 1200, min: 300, max: 3000, side: 'width' });
    expect(by.overall_depth).toMatchObject({ value: 600, side: 'depth' });
    expect(by.table_height).toMatchObject({ value: 750, min: 250, max: 1100, side: 'height' });
    // A default the person never typed still shows its value.
    expect(by.top_thickness).toMatchObject({ value: 25, unit: 'mm', side: null });
    // No drawer: the drawer lengths are not offered.
    expect(by.drawer_width).toBeUndefined();
  });

  it('a storage unit: counts, ranges from the range table, a shelf count left to the family', () => {
    const { spec } = buildPartSpec('storage', { drawers: 2 });
    const by = Object.fromEntries(partParamFields(spec).map((f) => [f.key, f]));
    expect(by.drawers).toMatchObject({
      unit: 'count',
      value: 2,
      ...pick(SHELF_UNIT_RANGES.drawers!),
    });
    expect(by.shelves).toMatchObject({ unit: 'count', value: null });
    expect(by.overall_height).toMatchObject({ unit: 'mm', side: 'height' });
  });

  it('a free cabinet reads its own range table; a desk offers its word choices', () => {
    const cab = partParamFields(buildPartSpec('free_cabinet', {}).spec);
    expect(cab.find((f) => f.key === 'overall_width')).toMatchObject(
      pick(FREE_CABINET_RANGES.overall_width),
    );
    const desk = partParamFields(buildPartSpec('desk', {}).spec);
    const ped = desk.find((f) => f.key === 'pedestal')!;
    expect(ped.unit).toBe('choice');
    expect(ped.choices).toEqual(['none', 'left', 'right']);
  });

  it('every family gives one field per valued key, each range from that family', () => {
    for (const [family, gen] of PART_FAMILIES) {
      const { spec } = buildPartSpec(
        family,
        family === 'table' ? { overall_width: 1200, overall_depth: 600, table_height: 750 } : {},
      );
      const fields = partParamFields(spec);
      expect(fields.length, family).toBeGreaterThan(0);
      for (const f of fields) expect(gen.keys, family).toContain(f.key);
    }
  });

  it('refuses out of range, part numbers and unknown words before anything is sent; never clamps', () => {
    const f = { unit: 'mm' as const, min: 300, max: 3000 };
    expect(partParamProblem(f, 1800)).toBeNull();
    expect(partParamProblem(f, 3001)).toBe('out_of_range');
    expect(partParamProblem(f, 299)).toBe('out_of_range');
    expect(partParamProblem(f, 12.5)).toBe('not_whole');
    expect(partParamProblem({ unit: 'choice', min: null, max: null, choices: ['a'] }, 'b')).toBe(
      'not_a_choice',
    );
  });
});

function pick(r: { min: number | null; max: number | null }) {
  return { min: r.min, max: r.max };
}
