import { HomeKind, PlanBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BRIEF, parseBrief } from '../language';
import { ROOM_TABLE } from './rooms';
import {
  HOME_TYPOLOGIES,
  HOME_TYPOLOGY_ORDER,
  isPlottedHome,
  typologyTargetMm2,
} from './typologies';

describe('DS-051 home typologies', () => {
  it('covers every home kind in the contract, in wizard order', () => {
    expect([...HOME_TYPOLOGY_ORDER].sort()).toEqual([...HomeKind.options].sort());
    for (const k of HomeKind.options) {
      const t = HOME_TYPOLOGIES[k];
      expect(t.id).toBe(k);
      expect(t.description.length).toBeLessThan(100);
      expect(t.notes.length).toBeGreaterThan(0);
    }
  });

  it('applies plot screening only to plotted homes', () => {
    expect(isPlottedHome('apartment')).toBe(false);
    expect(isPlottedHome('independent_house')).toBe(true);
    expect(isPlottedHome('row_house')).toBe(true);
    expect(isPlottedHome('villa')).toBe(true);
    expect(HOME_TYPOLOGIES.row_house.side_open_space).toBe(false);
  });

  it('overrides only targets, never minimums, and only for the villa today', () => {
    expect(typologyTargetMm2('apartment', 'living')).toBeNull();
    expect(typologyTargetMm2('independent_house', 'living')).toBeNull();
    expect(typologyTargetMm2('row_house', 'living')).toBeNull();
    const v = typologyTargetMm2('villa', 'living')!;
    expect(v).toBeGreaterThan(ROOM_TABLE.living.target_area_mm2);
    for (const t of Object.values(HOME_TYPOLOGIES.villa.target_overrides))
      expect(t!.source.source_id).toBe('tatva-assumption');
  });
});

describe('DS-051 brief reader: home words', () => {
  const home = (text: string) => parseBrief(text).brief.home;

  it('reads row house and villa', () => {
    expect(home('3BHK row house 20x50 ft')).toBe('row_house');
    expect(home('a rowhouse with pooja')).toBe('row_house');
    expect(home('villa 12 x 18 m, 4 bedrooms')).toBe('villa');
  });

  it('reads kothi, bungalow and house as an independent house, flat as an apartment', () => {
    expect(home('4 bedroom kothi')).toBe('independent_house');
    expect(home('bungalow 40x60')).toBe('independent_house');
    expect(home('independent house 30x40')).toBe('independent_house');
    expect(home('2bhk flat')).toBe('apartment');
  });

  it('keeps the earlier reading when no home word is given', () => {
    expect(parseBrief('3bhk', { ...DEFAULT_BRIEF, home: 'villa' }).brief.home).toBe('villa');
  });

  it('every parsed brief passes the contract', () => {
    for (const t of ['row house', 'villa', 'kothi', 'flat'])
      expect(PlanBrief.safeParse(parseBrief(t).brief).success, t).toBe(true);
  });
});
