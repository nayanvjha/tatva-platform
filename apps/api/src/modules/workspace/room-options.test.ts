import { VASTU_INTERPRETATIONS_NOTE } from '@tatva/contracts';
import { VASTU_GUIDANCE_LINE } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { conceptCategories, conceptMaterials } from './concept-products';
import {
  BUDGET_WORDS,
  VASTU_ASK_FACING_LINE,
  storedRoomOptions,
  wallGuidance,
  withBudgetWords,
} from './room-options';

describe('RR-8 budget words', () => {
  it('follow the member words, never cut the band, and hold no amount', () => {
    expect(withBudgetWords('Calm', null, 1000)).toBe('Calm');
    expect(withBudgetWords('', 'simple', 1000)).toBe(BUDGET_WORDS.simple);
    expect(withBudgetWords('Calm', 'mid', 1000)).toBe(`Calm ${BUDGET_WORDS.mid}`);
    const long = withBudgetWords('x'.repeat(1000), 'premium', 1000);
    expect(long.length).toBeLessThanOrEqual(1000);
    expect(long.endsWith(BUDGET_WORDS.premium)).toBe(true);
    for (const w of Object.values(BUDGET_WORDS)) expect(w).not.toMatch(/₹|Rs|\d|price|—/i);
  });

  it('reads stored options and ignores anything else', () => {
    expect(storedRoomOptions({ budget_band: 'mid', wall_facing: 'ne' })).toEqual({
      budget_band: 'mid',
      wall_facing: 'ne',
    });
    expect(storedRoomOptions({ budget_band: 5, wall_facing: 'up' })).toEqual({
      budget_band: null,
      wall_facing: null,
    });
    expect(storedRoomOptions(null)).toEqual({ budget_band: null, wall_facing: null });
  });
});

describe('RR-8 Vastu guidance for one wall', () => {
  it('uses the shared rules for the room and the wall the member named', () => {
    const k = wallGuidance('kitchen_modular', null, 'e');
    const text = k.lines.join('\n');
    expect(text).toContain('Kitchen in the south-east part of the home');
    expect(text).toContain('The cook faces east while cooking.');
    expect(text).toContain('This wall faces east, one of the directions it names.');
    expect(text).not.toContain('head toward');
    expect(k.note).toBe(VASTU_INTERPRETATIONS_NOTE);
    expect(k.footer).toBe(VASTU_GUIDANCE_LINE);
  });

  it('asks for the direction instead of guessing; a bathroom gets the water lines', () => {
    const b = wallGuidance('bathroom', null, 'unsure');
    expect(b.lines.at(-1)).toBe(VASTU_ASK_FACING_LINE);
    expect(b.lines.join(' ')).toContain('basins, showers and taps');
    expect(b.lines.join(' ')).not.toContain('This wall faces');
    expect(wallGuidance('auto', null, null).lines.at(-1)).toBe(VASTU_ASK_FACING_LINE);
  });

  it('keeps lines short and plain', () => {
    for (const f of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const) {
      const g = wallGuidance('bedroom_master', null, f);
      expect(g.lines.length).toBeLessThanOrEqual(12);
      for (const l of g.lines) {
        expect(l.length).toBeLessThanOrEqual(240);
        expect(l).not.toContain('—');
      }
    }
  });
});

describe('RR-7 concept words to catalogue terms', () => {
  it('maps plain material words only', () => {
    expect(conceptMaterials(['teak', 'cane-weave', 'brass'])).toEqual([
      'solid_wood',
      'cane_rattan',
    ]);
    expect(conceptMaterials(['lime-plaster', 'concrete'])).toEqual([]);
    expect(conceptMaterials(undefined)).toEqual([]);
  });

  it('narrows the room categories to the furniture the concept names', () => {
    expect(conceptCategories('bedroom', ['low platform bed'])).toEqual(['bed']);
    expect(conceptCategories('bedroom', ['low seating'])).toContain('side_table');
    expect(conceptCategories(null, ['sofa'])).toEqual([]);
    // Fitted, made-to-measure units are never offered as similar.
    expect(conceptCategories('kitchen', [])).not.toContain('kitchen_base');
  });
});
