import { PlanGenericFurnitureKey } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { editWords } from '../conversation/interpret-edit';
import { GENERIC_FURNITURE, genericFurniture } from './generic';
import { blankFurniture, FURNITURE_WORDS, furnitureMentions } from './words';

const keyOf = (s: string) => furnitureMentions(editWords(s))[0]?.key ?? null;

describe('BF-091 FURNITURE_WORDS', () => {
  it('maps every word to a key the generic list holds', () => {
    for (const w of FURNITURE_WORDS) expect(genericFurniture(w.key), w.re.source).toBeDefined();
  });

  it('keeps the contract key list equal to GENERIC_FURNITURE', () => {
    expect([...PlanGenericFurnitureKey.options].sort()).toEqual(
      GENERIC_FURNITURE.map((f) => f.key).sort(),
    );
  });

  it('reads the pieces of requirement 6, English, Hindi and Hinglish', () => {
    const cases: [string, string][] = [
      ['add a king-size bed', 'bed_king'],
      ['king size bed', 'bed_king'],
      ['a queen bed', 'bed_queen'],
      ['a double bed', 'bed_double'],
      ['a single bed', 'bed_single'],
      ['a six-seater dining table', 'dining_6'],
      ['a 6 seater dining table', 'dining_6'],
      ['a four-seater dining table', 'dining_4'],
      ['a 3 seater sofa', 'sofa_3seat'],
      ['a two-seater sofa', 'sofa_2seat'],
      ['an L-shaped sofa', 'sofa_l'],
      ['a wardrobe', 'wardrobe_2door'],
      ['a three-door wardrobe', 'wardrobe_3door'],
      ['a study table', 'study_table'],
      ['a pooja unit', 'pooja_unit'],
      ['a tv unit', 'tv_unit'],
      ['a coffee table', 'coffee_table'],
      ['a fridge', 'fridge_space'],
      ['chhe log ke liye dining table', 'dining_6'],
      ['almari lagao', 'wardrobe_2door'],
      ['डबल बेड हटा दो', 'bed_double'],
      ['सोफा हटा दो', 'sofa_3seat'],
      ['अलमारी लगाओ', 'wardrobe_2door'],
      ['कुर्सी लगाओ', 'study_chair'],
    ];
    for (const [s, key] of cases) expect(keyOf(s), s).toBe(key);
  });

  it('does not read rooms as pieces', () => {
    expect(keyOf('make the bed room bigger')).toBeNull();
    expect(keyOf('add a bedroom')).toBeNull();
    expect(keyOf('move the dining room')).toBeNull();
    expect(keyOf('add a pooja room')).toBeNull();
  });

  it('blanks pieces so room words inside them are not read', () => {
    const t = 'remove the study table';
    const out = blankFurniture(t, furnitureMentions(t));
    expect(out).not.toContain('study');
    expect(out).toHaveLength(t.length);
  });

  it('marks kind words as bare', () => {
    expect(furnitureMentions('turn the bed')[0]).toMatchObject({ key: 'bed_double', bare: true });
    expect(furnitureMentions('turn the double bed')[0]).toMatchObject({ bare: false });
  });
});
