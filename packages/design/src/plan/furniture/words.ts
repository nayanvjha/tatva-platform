import type { PlanGenericFurnitureKey } from '@tatva/contracts';

/**
 * BF-091 (D-BF-0913; REVIEW): the one table that turns a person's words for a piece into a
 * `GENERIC_FURNITURE` key, kept beside the list (requirement 7; a test fails when a word maps to a
 * key the list does not hold). It is read on the reader's normalised words (`editWords`: lower
 * case, Hindi written in Devanagari read as Hinglish where the reader knows it), so Hindi and
 * Hinglish forms sit beside the English ones.
 *
 * Specific words come first ("king-size bed" before "bed"); the first match at a place wins. A
 * `bare` word ("bed", "sofa", "wardrobe") names a kind of piece, not a size: as a reference it
 * means any piece of that category ("turn the bed"), and to add one it takes a default piece the
 * preview names ("add a bed" adds a Double bed, D-BF-0913). A seat count in the words ("six-seater",
 * "chhe log ke liye") is part of the piece, not a number of pieces.
 */
export interface FurnitureWord {
  re: RegExp;
  key: PlanGenericFurnitureKey;
  /** A kind of piece rather than one size ("bed", "sofa"). */
  bare?: boolean;
}

const SEATS6 = String.raw`(?:6|six|chhe|chhah|chheh|छह|छः)`;
const SEATS4 = String.raw`(?:4|four|char|chaar|चार)`;
const SEATS3 = String.raw`(?:3|three|teen|तीन)`;
const SEATS2 = String.raw`(?:2|two|do|दो)`;
const SEATER = String.raw`[- ]?(?:seater|seat|seats|sitter)`;
const DINING = String.raw`(?:dining|khane ki|खाने की)\s*(?:table|set|mez|टेबल|मेज़|मेज)`;
const TABLE = String.raw`(?:table|mez|टेबल|मेज़|मेज)`;

/** Words for pieces, most specific first. */
export const FURNITURE_WORDS: readonly FurnitureWord[] = [
  // Beds.
  {
    re: /\bking(?:[- ]?size[d]?)? ?(?:beds?|palang)\b|किंग\s*(?:साइज़|साइज)?\s*(?:बेड|पलंग)/,
    key: 'bed_king',
  },
  {
    re: /\bqueen(?:[- ]?size[d]?)? ?(?:beds?|palang)\b|क्वीन\s*(?:साइज़|साइज)?\s*(?:बेड|पलंग)/,
    key: 'bed_queen',
  },
  { re: /\b(?:double|dabal) ?(?:beds?|palang)\b|डबल\s*(?:बेड|पलंग)/, key: 'bed_double' },
  { re: /\bsingle ?(?:beds?|palang|cot)\b|सिंगल\s*(?:बेड|पलंग)/, key: 'bed_single' },
  { re: /\b(?:baby ?cot|crib|cradle|palna|jhula)\b|पालना/, key: 'cot_baby' },
  { re: /\b(?:bed|beds|palang|charpai)\b(?! ?rooms?\b)|बेड|पलंग/, key: 'bed_double', bare: true },
  // Wardrobes and storage.
  {
    re: new RegExp(String.raw`\b${SEATS3}[- ]?door (?:wardrobe|almirah|almari|cupboard)\b`),
    key: 'wardrobe_3door',
  },
  {
    re: new RegExp(String.raw`\b${SEATS2}[- ]?door (?:wardrobe|almirah|almari|cupboard)\b`),
    key: 'wardrobe_2door',
  },
  { re: /\bsliding(?:[- ]door)? (?:wardrobe|almirah|almari|cupboard)\b/, key: 'wardrobe_sliding' },
  {
    re: /\b(?:wardrobes?|almirahs?|almari|almira|alamari|cupboards?)\b|अलमारी/,
    key: 'wardrobe_2door',
    bare: true,
  },
  { re: /\bchest of drawers\b|\bdrawer (?:unit|chest)\b/, key: 'chest_of_drawers' },
  { re: /\b(?:dressers?|dressing table|shringar (?:mez|table))\b|ड्रेसिंग\s*टेबल/, key: 'dresser' },
  { re: /\b(?:side|bedside|night) ?(?:tables?|stands?)\b|\bnightstands?\b/, key: 'side_table' },
  // Living.
  { re: /\bl[- ]?shaped? sofa\b|\bl sofa\b|\bcorner sofa\b|एल\s*शेप\s*सोफ़?ा/, key: 'sofa_l' },
  {
    re: new RegExp(
      String.raw`\b${SEATS3}${SEATER} (?:sofa|couch)\b|\b(?:sofa|couch) for ${SEATS3}\b`,
    ),
    key: 'sofa_3seat',
  },
  {
    re: new RegExp(
      String.raw`\b${SEATS2}${SEATER} (?:sofa|couch)\b|\bloveseat\b|\b(?:sofa|couch) for ${SEATS2}\b`,
    ),
    key: 'sofa_2seat',
  },
  {
    re: /\b(?:armchairs?|arm chairs?|single seat(?:er)?(?: sofa)?|easy chairs?)\b/,
    key: 'armchair',
  },
  { re: /\b(?:sofas?|couch|couches|sofa set)\b|सोफ़ा|सोफा/, key: 'sofa_3seat', bare: true },
  { re: /\b(?:coffee|centre|center) ?(?:tables?)\b/, key: 'coffee_table' },
  {
    re: /\b(?:tv|t\.v\.|television) ?(?:unit|cabinet|stand|console)\b|टीवी\s*(?:यूनिट|स्टैंड)/,
    key: 'tv_unit',
  },
  { re: /\b(?:bookshel(?:f|ves)|book ?shel(?:f|ves)|bookcases?|book ?racks?)\b/, key: 'bookshelf' },
  { re: /\bconsole (?:table|unit)\b/, key: 'console_table' },
  // Dining.
  {
    re: new RegExp(
      String.raw`\b${SEATS6}${SEATER} ${DINING}|${DINING} for ${SEATS6}\b|\b${SEATS6} (?:log|logon|people|persons) ke liye ${DINING}|${SEATS6}\s*(?:लोग|लोगों)\s*के\s*लिए\s*${DINING}`,
    ),
    key: 'dining_6',
  },
  {
    re: new RegExp(
      String.raw`\b${SEATS4}${SEATER} ${DINING}|${DINING} for ${SEATS4}\b|\b${SEATS4} (?:log|logon|people|persons) ke liye ${DINING}|${SEATS4}\s*(?:लोग|लोगों)\s*के\s*लिए\s*${DINING}`,
    ),
    key: 'dining_4',
  },
  { re: new RegExp(DINING), key: 'dining_4', bare: true },
  { re: /\bcrockery (?:unit|cabinet|cupboard)\b|\bcrockery\b/, key: 'crockery_unit' },
  { re: /\bbench(?:es)?\b/, key: 'bench' },
  // Study.
  {
    re: new RegExp(
      String.raw`\b(?:study|writing|work|padhai ki|पढ़ाई की)\s*${TABLE}|\bstudy desk\b|\bdesks?\b`,
    ),
    key: 'study_table',
  },
  {
    re: /\b(?:study|office|desk|computer) chairs?\b|\bchairs?\b|\bkursi(?:yan|yaan)?\b|कुर्सी|कुर्सियां|कुर्सियाँ/,
    key: 'study_chair',
  },
  // Kitchen and utility.
  {
    re: /\bkitchen (?:base(?: units?)?|counter|platform|cabinets?)(?: run)?\b|\bbase units?\b|\bkitchen run\b/,
    key: 'kitchen_base_run',
  },
  { re: /\b(?:fridge|refrigerator)(?: space)?\b|फ्रिज/, key: 'fridge_space' },
  { re: /\bwashing machine(?: space)?\b|वॉशिंग\s*मशीन/, key: 'washing_machine_space' },
  // Pooja and foyer.
  {
    re: /\b(?:pooja|puja|mandir|temple) (?:unit|cabinet|shelf|stand)\b|\bpooja mandir\b|पूजा\s*(?:यूनिट|मंदिर)/,
    key: 'pooja_unit',
  },
  { re: /\bshoe ?(?:rack|cabinet|stand)s?\b|\bjoota rack\b|जूता\s*रैक/, key: 'shoe_rack' },
];

/** Words that say a piece is meant without naming one the list knows ("a table", "furniture"). */
export const FURNITURE_HINT =
  /\b(?:table|tables|mez|furniture|piece of furniture|cabinet|stool|almirah)\b|टेबल|मेज़|मेज|फर्नीचर/;

export interface FurnitureMention {
  start: number;
  end: number;
  key: PlanGenericFurnitureKey;
  bare: boolean;
  /** The matched words. */
  words: string;
}

/** Every piece named in normalised words, in order, the most specific word winning at each place. */
export function furnitureMentions(t: string): FurnitureMention[] {
  const found: FurnitureMention[] = [];
  for (const w of FURNITURE_WORDS) {
    const re = new RegExp(w.re.source, w.re.flags.includes('g') ? w.re.flags : `${w.re.flags}g`);
    for (const m of t.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (found.some((f) => start < f.end && f.start < end)) continue;
      found.push({ start, end, key: w.key, bare: w.bare ?? false, words: m[0] });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The same words with each mention blanked (same length), so room words inside a piece's
 * name ("study table", "dining table", "pooja unit") are not read as rooms. */
export function blankFurniture(t: string, ms: readonly FurnitureMention[]): string {
  let out = t;
  for (const m of ms) out = out.slice(0, m.start) + ' '.repeat(m.end - m.start) + out.slice(m.end);
  return out;
}
