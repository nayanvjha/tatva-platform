import type { RoomReadingV3 } from '@tatva/contracts';

/**
 * LIVE-02 (F-2, decision register 25 Nov 2026): religious and devotional objects. A redesign or an
 * edit keeps them exactly where and as they are unless the member's own words ask to change one.
 * Words only, matched on whole words so a word that only contains one (such as "godown") never
 * counts. English, Hindi and Hinglish names that homes in India use.
 */
export const SACRED_RE =
  /\b(?:idols?|deit(?:y|ies)|murtis?|moortis?|pooja|poojas|puja|pujas|mandirs?|temples?|altars?|shrines?|diyas?|deeyas?|deepams?|rangolis?|kolams?|gods?|goddess(?:es)?|bhagwan|bhagwaan|ganesh(?:a|ji)?|ganpati|lakshmi|laxmi|krishna|shiva|shivling|hanuman|durga|saraswati|ram\s*darbar|sai\s*baba|buddha|jesus|mary|crucifix|rosary|guru\s*nanak|gurbani|religious|devotional|sacred|holy|prayers?|kalash|tulsi|aarti|agarbatti)\b/i;

const norm = (s: string) => s.replace(/[_-]+/g, ' ').trim();

/** Whether a part name (a reading or segment label) is a religious or devotional object. */
export function isSacredLabel(label: string | null | undefined): boolean {
  return !!label && SACRED_RE.test(norm(label));
}

/** Whether the member's own words name a religious or devotional object. */
export function mentionsSacred(words: string | null | undefined): boolean {
  return !!words && SACRED_RE.test(norm(words));
}

/**
 * The sacred objects a room reading saw, as plain words for the rule (empty when the reading has
 * none or there is no reading). A wall niche is named too: in homes in India it often holds an idol.
 */
export function sacredFromReading(reading: RoomReadingV3 | null | undefined): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (w: string) => {
    if (!out.includes(w)) out.push(w);
  };
  for (const f of reading.features) {
    if (f.slug === 'pooja_unit') add('the pooja unit and everything on it');
    if (f.slug === 'niche') add('the wall niche and anything standing in it');
  }
  for (const f of reading.furniture) {
    if (isSacredLabel(f.category)) add(`the ${norm(f.category)}`);
  }
  return out.slice(0, 4);
}
