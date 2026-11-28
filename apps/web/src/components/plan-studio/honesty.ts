/**
 * BF-020 (D-BF-0205, REVIEW): the one home of the honesty labels (spec `07` section 6, copy deck
 * `label.*`). Every screen that says who answered imports from here; no label is ever copied.
 * On the rule path the word "AI" may appear only inside these exact labels (D-BF-0204).
 */
export const HONESTY_LABELS = Object.freeze({
  ruleReader: "Understood by Tatva's rule-based reader (not Tatva AI)",
  model: 'Suggested by Tatva AI. Check before applying',
  ruleTable: "From Tatva's rule table",
  modelExplained: "Explained by Tatva AI from Tatva's rule table",
  layout: "Made by Tatva's layout rules (not Tatva AI)",
} as const);

export type HonestyLabelKey = keyof typeof HONESTY_LABELS;

const AI_WORD = /\bAI\b/;

/**
 * Throws when `text` still says "AI" after every exact occurrence of each honesty label is
 * removed. Only exact, case-sensitive label strings are removed: a reworded, partial or
 * case-changed label is not, so its "AI" still fails.
 */
export function assertNoAiWord(text: string): void {
  let rest = text;
  // Longest first, so no label is cut short by a shorter one inside it.
  const labels = Object.values(HONESTY_LABELS).sort((a, b) => b.length - a.length);
  for (const label of labels) rest = rest.split(label).join(' ');
  const m = AI_WORD.exec(rest);
  if (m) {
    const from = Math.max(0, m.index - 30);
    const near = rest
      .slice(from, m.index + 32)
      .replace(/\s+/g, ' ')
      .trim();
    throw new Error(`The word "AI" appears outside an honesty label: "${near}"`);
  }
}
