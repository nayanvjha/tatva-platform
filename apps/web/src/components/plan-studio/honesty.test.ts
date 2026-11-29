import { describe, expect, it } from 'vitest';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';

/** BF-020 (D-BF-0204, D-BF-0205): the five honesty labels and the "no Tatva AI word" check. */
describe('HONESTY_LABELS', () => {
  it('holds exactly the five labels from 07 section 6, word for word', () => {
    expect(HONESTY_LABELS).toEqual({
      ruleReader: "Understood by Tatva's rule-based reader (not Tatva AI)",
      model: 'Suggested by Tatva AI. Check before applying',
      ruleTable: "From Tatva's rule table",
      modelExplained: "Explained by Tatva AI from Tatva's rule table",
      layout: "Made by Tatva's layout rules (not Tatva AI)",
    });
  });

  it('is frozen', () => {
    expect(Object.isFrozen(HONESTY_LABELS)).toBe(true);
  });
});

describe('assertNoAiWord', () => {
  it('passes on text holding each label', () => {
    for (const label of Object.values(HONESTY_LABELS)) {
      expect(() => assertNoAiWord(`Bedrooms: 3. ${label}. Your plan`)).not.toThrow();
    }
    expect(() => assertNoAiWord(Object.values(HONESTY_LABELS).join('\n'))).not.toThrow();
  });

  it('passes on text with no Tatva AI word, and on words that only contain the letters', () => {
    expect(() => assertNoAiWord('Tatva said: a fair plan, AIR and rain')).not.toThrow();
  });

  it('throws on "Tatva AI helper"', () => {
    expect(() => assertNoAiWord('Ask Tatva AI helper')).toThrow(/Tatva AI helper/);
  });

  it('throws on a label with one word changed', () => {
    expect(() => assertNoAiWord("Understood by Tatva's rule reader (not Tatva AI)")).toThrow();
    expect(() => assertNoAiWord('Suggested by Tatva AI. Check before using')).toThrow();
    expect(() =>
      assertNoAiWord("understood by Tatva's rule-based reader (not Tatva AI)"),
    ).toThrow();
  });

  it('throws on "(not Tatva AI)" standing alone', () => {
    expect(() => assertNoAiWord('Tatva (not Tatva AI)')).toThrow(/not Tatva AI/);
  });
});
