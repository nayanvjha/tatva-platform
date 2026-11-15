import type { SimpleUnits } from '../display-units';

/**
 * BF-072 (spec `07` section 7 item 7): suggestion chips for "I could not understand that yet". A
 * short list of beginner sentences the rule-based reader does understand, in the person's units;
 * two or three are chosen by how many words they share with what was typed (the first ones when
 * none share a word). The technical `EDIT_EXAMPLES` in `language.ts` stay for the Advanced panel.
 */

/** Beginner sentences, each read by `interpretEdit` (checked in `suggest.test.ts`). */
export function beginnerEditExamples(units: SimpleUnits): string[] {
  const one = units === 'metric' ? '300 mm' : '1 ft';
  const two = units === 'metric' ? '600 mm' : '2 ft';
  return [
    `Make the living room ${two} bigger`,
    'Add one more bathroom',
    'Keep the pooja room',
    'Make the kitchen open',
    `Make the kitchen ${one} wider`,
    'Add a study next to the living room',
    'Move the kitchen to the south east',
    'Add an attached bathroom to the master bedroom',
    'Remove the store',
    "Don't change the outside walls",
  ];
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'and',
  'my',
  'me',
  'please',
  'i',
  'it',
  'is',
  'in',
  'on',
  'for',
  'with',
]);

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !STOP.has(w)),
  );

/** Two or three chips for `text`, most words in common first; ties keep the list's order. */
export function suggestEdits(text: string, units: SimpleUnits, count: 2 | 3 = 3): string[] {
  const said = words(text);
  const list = beginnerEditExamples(units);
  const scored = list.map((s, i) => {
    let n = 0;
    for (const w of words(s)) if (said.has(w)) n += 1;
    return { s, i, n };
  });
  scored.sort((a, b) => b.n - a.n || a.i - b.i);
  return scored.slice(0, count).map((x) => x.s);
}
