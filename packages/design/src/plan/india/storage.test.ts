import { describe, expect, it } from 'vitest';
import { REGIONAL_MATERIAL_NOTES, materialNotesFor } from './regional-materials';
import { STORAGE_ELEMENTS, storageForRoom } from './storage';
import { PLAN_MATERIALS } from '../india';

describe('DS-051 Indian storage elements', () => {
  it('has the loft, shoe rack and pooja unit, each with sizes and a placement', () => {
    expect(Object.keys(STORAGE_ELEMENTS).sort()).toEqual(['loft', 'pooja_unit', 'shoe_rack']);
    for (const e of Object.values(STORAGE_ELEMENTS)) {
      expect(e.placement.trim()).not.toBe('');
      expect(e.sizes.length).toBeGreaterThan(0);
      expect(e.room_types.length).toBeGreaterThan(0);
      for (const s of e.sizes) {
        expect(s.min !== undefined || s.max !== undefined, s.label).toBe(true);
        if (s.min !== undefined && s.max !== undefined) expect(s.min).toBeLessThanOrEqual(s.max);
      }
    }
  });

  it('takes the loft limits from MBBL 2016 clause 4.6', () => {
    const loft = STORAGE_ELEMENTS.loft.sizes;
    const head = loft.find((s) => s.label.startsWith('Clear headroom'))!;
    expect(head.min).toBe(2_200);
    expect(head.source).toEqual({ source_id: 'mbbl-2016', clause: '4.6.1' });
    expect(loft.find((s) => s.label.startsWith('Height'))!.max).toBe(1_500);
    expect(loft.find((s) => s.unit === 'share_of_floor')!.max).toBe(0.25);
  });

  it('lists the shoe rack for the foyer and the pooja unit for the living room', () => {
    expect(storageForRoom('foyer').map((e) => e.id)).toContain('shoe_rack');
    expect(storageForRoom('living').map((e) => e.id)).toContain('pooja_unit');
  });
});

describe('DS-051 regional material notes', () => {
  it('has a source on every note, unique ids and no price words', () => {
    const ids = REGIONAL_MATERIAL_NOTES.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const n of REGIONAL_MATERIAL_NOTES) {
      expect(n.source.source_id).not.toBe('tatva-assumption');
      expect(`${n.material} ${n.use} ${n.note}`).not.toMatch(
        /₹|\brs\.?\s|\bprice|\bcost|\brate\b/i,
      );
    }
  });

  it('covers all six regions and links only to swatches that exist', () => {
    for (const r of ['north', 'south', 'east', 'west', 'north_east', 'coastal'] as const)
      expect(materialNotesFor(r).length, r).toBeGreaterThan(0);
    const swatches = new Set(PLAN_MATERIALS.map((m) => m.id));
    for (const n of REGIONAL_MATERIAL_NOTES)
      if (n.plan_material_id) expect(swatches.has(n.plan_material_id), n.id).toBe(true);
  });
});
