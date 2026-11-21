import { describe, expect, it } from 'vitest';
import { searchNames, withinEdits } from '../src/modules/catalogue/catalogue-browse.service';

/** EC-006 (D-EC-0602): the fixed words a search can name, with a small allowance for slips. */
describe('searchNames', () => {
  it('names categories, materials and colours in plain words and plurals', () => {
    expect(searchNames('walnut beds')).toEqual({
      categories: ['bed'],
      materials: [],
      colours: ['walnut'],
    });
    expect(searchNames('solid wood wardrobes').categories).toEqual(['wardrobe']);
    expect(searchNames('solid wood wardrobes').materials).toContain('solid_wood');
    expect(searchNames('TV units').categories).toEqual(['tv_unit']);
  });

  it('allows one slip in a short word and none in a word under four letters', () => {
    expect(searchNames('sofaa').categories).toEqual(['sofa']);
    expect(searchNames('wardrob').categories).toEqual(['wardrobe']);
    expect(searchNames('cat').categories).toEqual([]);
    expect(searchNames('qqqq zzzz')).toEqual({ categories: [], materials: [], colours: [] });
  });

  it('measures edits', () => {
    expect(withinEdits('sofa', 'sofaa', 1)).toBe(true);
    expect(withinEdits('sofa', 'safaa', 1)).toBe(false);
    expect(withinEdits('wardrobe', 'wadrobe', 2)).toBe(true);
  });
});
