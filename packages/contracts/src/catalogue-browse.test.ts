import { describe, expect, it } from 'vitest';
import { CatalogueCategory } from './catalogue';
import {
  CATALOGUE_CATEGORY_LABEL,
  CATALOGUE_COLOUR_LABEL,
  CATALOGUE_MATERIAL_LABEL,
  CATALOGUE_PAIRS,
  CATALOGUE_ROOM_SHORTCUTS,
  CatalogueBrowseQuery,
  CatalogueBrowseResult,
  CatalogueCard,
  CatalogueCategoryList,
  CatalogueColour,
  CatalogueItemPage,
  CatalogueMaterial,
} from './catalogue-browse';
import { type z } from './zod';

/** Every key of a zod object shape, nested objects and arrays included. */
function keysOf(schema: z.ZodType): string[] {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> } })._zod.def;
  if (def.type === 'object') {
    const shape = def.shape as Record<string, z.ZodType>;
    return Object.entries(shape).flatMap(([k, v]) => [k, ...keysOf(v)]);
  }
  if (def.type === 'array') return keysOf(def.element as z.ZodType);
  if (def.type === 'nullable' || def.type === 'optional') return keysOf(def.innerType as z.ZodType);
  return [];
}

describe('EC-006 member browse shapes', () => {
  it('carry no price, rate or currency field anywhere (D-BF-0920, D-EC-0601)', () => {
    for (const s of [
      CatalogueCard,
      CatalogueBrowseResult,
      CatalogueItemPage,
      CatalogueCategoryList,
    ]) {
      const keys = keysOf(s);
      expect(keys.length).toBeGreaterThan(3);
      for (const k of ['price', 'prices', 'amount_paise', 'currency', 'price_type', 'mrp', 'rate'])
        expect(keys).not.toContain(k);
    }
  });

  it('never carries supplier contact details', () => {
    const keys = keysOf(CatalogueItemPage);
    for (const k of ['contact_name', 'contact_phone', 'contact_email', 'legal_name', 'notes'])
      expect(keys).not.toContain(k);
  });

  it('refuses a price band, a price sort and an inverted size range', () => {
    expect(CatalogueBrowseQuery.safeParse({ price_band: 'low' }).success).toBe(false);
    expect(CatalogueBrowseQuery.safeParse({ sort: 'price' }).success).toBe(false);
    expect(
      CatalogueBrowseQuery.safeParse({ min_width_mm: '2000', max_width_mm: '1000' }).success,
    ).toBe(false);
    expect(CatalogueBrowseQuery.parse({ verified_only: 'true', page: '2' })).toEqual({
      verified_only: true,
      page: 2,
    });
  });

  it('labels every category, material and colour, and the rooms and pairs use real categories', () => {
    for (const c of CatalogueCategory.options) expect(CATALOGUE_CATEGORY_LABEL[c]).toBeTruthy();
    for (const m of CatalogueMaterial.options) expect(CATALOGUE_MATERIAL_LABEL[m]).toBeTruthy();
    for (const c of CatalogueColour.options) expect(CATALOGUE_COLOUR_LABEL[c]).toBeTruthy();
    for (const r of CATALOGUE_ROOM_SHORTCUTS)
      for (const c of r.categories) expect(CatalogueCategory.options).toContain(c);
    for (const [k, list] of Object.entries(CATALOGUE_PAIRS)) {
      expect(CatalogueCategory.options).toContain(k);
      for (const c of list ?? []) expect(CatalogueCategory.options).toContain(c);
    }
  });
});
