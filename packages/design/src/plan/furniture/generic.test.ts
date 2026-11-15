import { PlanFurnitureCategory } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { figureBasisProblem, INDIA_SOURCES, TATVA_ASSUMPTION } from '../india/sources';
import {
  GENERIC_ESTIMATE_LABEL,
  GENERIC_FURNITURE,
  genericFurnitureFor,
  genericSizeLine,
  isEstimate,
} from './generic';

describe('BF-090 generic furniture data', () => {
  it('has 28 to 34 pieces with unique keys', () => {
    expect(GENERIC_FURNITURE.length).toBeGreaterThanOrEqual(28);
    expect(GENERIC_FURNITURE.length).toBeLessThanOrEqual(34);
    const keys = GENERIC_FURNITURE.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('gives every size a sound basis', () => {
    for (const f of GENERIC_FURNITURE) {
      expect(f.basis, f.key).toBeDefined();
      expect(figureBasisProblem(f.basis), f.key).toBeNull();
      expect(PlanFurnitureCategory.safeParse(f.category).success, f.key).toBe(true);
      for (const v of [f.width_mm, f.depth_mm, f.height_mm]) {
        expect(v, f.key).toBeGreaterThanOrEqual(10);
        expect(v, f.key).toBeLessThanOrEqual(20_000);
      }
    }
  });

  it('cites only registered sources a person read, and labels every other size an estimate', () => {
    for (const f of GENERIC_FURNITURE) {
      if (f.basis.source_id === TATVA_ASSUMPTION) {
        expect(isEstimate(f)).toBe(true);
        expect(genericSizeLine(f)).toBe(GENERIC_ESTIMATE_LABEL);
      } else {
        const s = INDIA_SOURCES.find((x) => x.id === f.basis.source_id)!;
        expect(s.verified, f.key).toBe(true);
        expect(s.accessed, f.key).not.toBeNull();
        expect(genericSizeLine(f)).toMatch(/^Size from /);
      }
    }
    const cited = GENERIC_FURNITURE.filter((f) => !isEstimate(f)).map((f) => f.key);
    expect(cited.sort()).toEqual(['dining_4', 'dining_6', 'kitchen_base_run']);
  });

  it('follows NKBA Guideline 9a for the dining widths (610 mm a diner)', () => {
    const d4 = GENERIC_FURNITURE.find((f) => f.key === 'dining_4')!;
    const d6 = GENERIC_FURNITURE.find((f) => f.key === 'dining_6')!;
    expect(d4.width_mm).toBe(2 * 610);
    expect(d6.width_mm).toBe(3 * 610);
    expect(d4.height_mm).toBe(762);
  });

  it('covers the pieces the prompt lists', () => {
    const keys = new Set(GENERIC_FURNITURE.map((f) => f.key));
    for (const k of [
      'bed_single',
      'bed_double',
      'bed_queen',
      'bed_king',
      'sofa_2seat',
      'sofa_3seat',
      'sofa_l',
      'coffee_table',
      'tv_unit',
      'dining_4',
      'dining_6',
      'wardrobe_2door',
      'wardrobe_3door',
      'wardrobe_sliding',
      'dresser',
      'side_table',
      'study_table',
      'study_chair',
      'bookshelf',
      'kitchen_base_run',
      'fridge_space',
      'washing_machine_space',
      'pooja_unit',
      'shoe_rack',
      'armchair',
      'bench',
    ])
      expect(keys.has(k), k).toBe(true);
  });

  it('uses plain labels with no product or brand names', () => {
    for (const f of GENERIC_FURNITURE) {
      expect(f.label).toMatch(/^[A-Z][A-Za-z -]+$/);
      expect(f.label).not.toMatch(
        /ikea|godrej|urban ladder|pepperfry|durian|nilkamal|wakefit|sleepwell|lg|samsung|whirlpool/i,
      );
      expect(JSON.stringify(f)).not.toMatch(/\u2014/);
    }
  });

  it('groups pieces by room type first', () => {
    const { first, other } = genericFurnitureFor('bedroom');
    expect(first.some((f) => f.key === 'bed_king')).toBe(true);
    expect(first.some((f) => f.key === 'sofa_3seat')).toBe(false);
    expect(first.length + other.length).toBe(GENERIC_FURNITURE.length);
  });
});
