import type { HomeRequirements, RequirementField, RequirementPatch } from '@tatva/contracts';
import type { PlannedQuestion } from './questions';

/**
 * BF-121 (D-BF-1212, D-BF-1214; REVIEW): the city the plot is in. Three small pure pieces, kept
 * out of the question planner and the reader so those files change by one call each:
 *
 * - `readCity`: the rule-based reader finds a city in the person's words ("in Gurgaon",
 *   "Pune mein"), only from the fixed list of names below, and returns it with its quote.
 * - `cityQuestion`: the optional question "Which city is your plot in?", asked at most once, after
 *   the essential questions, never for a flat, and never when a city is already known.
 * - `cityAnswerPatch`: a typed answer to that question as a patch (any city, kept as typed).
 *
 * The city picks a rule set only through the alias table in `site-rules` (no fuzzy match). The
 * names here are only words the reader recognises; they are not cities with rules.
 */

/** Exact copy (copy deck `question.city*`). */
export const CITY_QUESTION_COPY = {
  text: 'Which city is your plot in?',
  type: 'Type the city',
  skip: 'Skip',
} as const;

/** The longest city the person can give (the contract's limit). */
export const CITY_MAX = 60;

/**
 * City names the reader recognises in a sentence, old and new spellings both. A fixed list, not a
 * guess; a city not listed is still accepted as a typed answer to the city question.
 */
export const READER_CITY_NAMES: readonly string[] = [
  'Gurugram',
  'Gurgaon',
  'New Delhi',
  'Delhi',
  'Noida',
  'Greater Noida',
  'Ghaziabad',
  'Faridabad',
  'Sonipat',
  'Panipat',
  'Mumbai',
  'Bombay',
  'Navi Mumbai',
  'Thane',
  'Pune',
  'Nashik',
  'Nagpur',
  'Bengaluru',
  'Bangalore',
  'Mysuru',
  'Mysore',
  'Chennai',
  'Madras',
  'Coimbatore',
  'Madurai',
  'Hyderabad',
  'Secunderabad',
  'Visakhapatnam',
  'Vijayawada',
  'Kolkata',
  'Calcutta',
  'Ahmedabad',
  'Surat',
  'Vadodara',
  'Rajkot',
  'Jaipur',
  'Jodhpur',
  'Udaipur',
  'Lucknow',
  'Kanpur',
  'Varanasi',
  'Prayagraj',
  'Allahabad',
  'Agra',
  'Meerut',
  'Dehradun',
  'Chandigarh',
  'Mohali',
  'Panchkula',
  'Ludhiana',
  'Amritsar',
  'Jalandhar',
  'Indore',
  'Bhopal',
  'Raipur',
  'Patna',
  'Ranchi',
  'Bhubaneswar',
  'Guwahati',
  'Kochi',
  'Cochin',
  'Thiruvananthapuram',
  'Trivandrum',
  'Kozhikode',
  'Mangaluru',
  'Mangalore',
  'Srinagar',
  'Jammu',
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Longest first, so "New Delhi" wins over "Delhi". */
const NAMES = [...READER_CITY_NAMES]
  .sort((a, b) => b.length - a.length)
  .map((n) => escape(n).replace(/ /g, '\\s+'))
  .join('|');
const IN_CITY = new RegExp(String.raw`\b(?:in|at)\s+(${NAMES})\b`, 'iu');
const CITY_MEIN = new RegExp(String.raw`\b(${NAMES})\s+(?:mein|mai|main|me)\b`, 'iu');

export interface CityRead {
  /** The city as the person wrote it ("Gurgaon"). */
  city: string;
  /** The person's own words around it ("in Gurgaon"). */
  quote: string;
}

/** The city in the person's words, or null. Never a guess: listed names with "in", "at" or "mein". */
export function readCity(text: string): CityRead | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const m = IN_CITY.exec(text) ?? CITY_MEIN.exec(text);
  if (!m) return null;
  const city = m[1]!.replace(/\s+/g, ' ').trim();
  const quote = m[0].replace(/\s+/g, ' ').trim();
  return city && city.length <= CITY_MAX ? { city, quote } : null;
}

/** Plain text only: no tags, angle brackets or control characters; spaces collapsed; capped. */
export function plainCity(text: string): string {
  return [...text.replace(/<[^>]*>/g, ' ')]
    .map((ch) => (ch === '<' || ch === '>' || ch.charCodeAt(0) < 32 || ch === '\u007f' ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CITY_MAX)
    .trim();
}

/** A typed answer to the city question as a patch ("answered"), or null when nothing is left. */
export function cityAnswerPatch(text: string): RequirementPatch | null {
  if (typeof text !== 'string') return null;
  const city = plainCity(text);
  if (!city) return null;
  return { city, quotes: [{ field: 'city', quote: city }] };
}

/**
 * The city question, or null. Optional: it never blocks generation, and the screen offers
 * "Make my designs" while it is open. Asked once (skipped when asked, answered "not sure" or
 * skipped before, or when a city is known), and not for a flat (plot rules are for plots).
 */
export function cityQuestion(
  req: HomeRequirements,
  skip: (f: RequirementField) => boolean,
): PlannedQuestion | null {
  if (req.home === 'apartment') return null;
  if (typeof req.city === 'string' && req.city.trim()) return null;
  if (skip('city')) return null;
  return {
    field: 'city',
    text: CITY_QUESTION_COPY.text,
    options: [],
    allowNotSure: true,
    allowType: true,
    allowSkip: true,
    typeLabel: CITY_QUESTION_COPY.type,
    optional: true,
    blocking: false,
  };
}
