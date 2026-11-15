import type { PlanToolCall, RegeneratePreference, RoomType } from '@tatva/contracts';

/**
 * BF-051 (D-BF-0517, REVIEW): the rule-based reader's sentences for new designs, in English, Hindi
 * (Devanagari) and Hinglish, once designs exist. It turns "show me another design", "a more
 * affordable option", "kam kharche wala", "follow Vastu" and "keep the pooja room and show me
 * others" into `regenerate` calls (an `add_lock` first for "keep ..."), each carrying the
 * person's own words as the quote. It never sets `variation` (the screen counts presses) and never
 * names a lock id. "Make the living room bigger" is an edit of the current plan, not new designs:
 * it is answered as `edit` (BF-072 brings edits in words), with the suggestion to show designs
 * with a bigger living room instead. Plain regular expressions; no model.
 */

export type RegenerateReading =
  | { kind: 'regenerate'; calls: PlanToolCall[]; prefer: RegeneratePreference[] }
  | { kind: 'edit'; suggestion: string }
  | null;

/** The suggestion button for an edit in words until BF-072 (copy deck `regen.edit_suggestion`). */
export const EDIT_SUGGESTION_BIGGER_LIVING = 'Show designs with a bigger living room';
export const EDIT_SUGGESTION_OTHER = 'Show me other designs';

const norm = (t: string) =>
  t.toLowerCase().normalize('NFC').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/** Another design or option, in any of the three ways of saying it. */
const ANOTHER: readonly RegExp[] = [
  /\b(another|different|other|new|more|fresh)\s+(design|option|layout|plan|idea)s?\b/,
  /\bshow (me )?(some )?(others|more|other ones|something else)\b/,
  /\b(design|option|layout|plan)s? (again|once more)\b/,
  /\b(try|make) again\b/,
  /\b(dusra|doosra|dusri|doosri|aur|naya|nayi|naye|alag)\s+(design|option|layout|plan|naksha)s?\b/,
  /\b(aur|dusre|doosre)\s+(options|designs|layouts)\b/,
  /\b(design|option|layout|naksha)s? (dikhao|dikhaiye|dikha do|batao)\b/,
  /(दूसरा|दूसरी|और|नया|नई)\s*(डिज़ाइन|डिजाइन|विकल्प|नक्शा|लेआउट)/,
  /(डिज़ाइन|डिजाइन|विकल्प|नक्शा)\s*(दिखाओ|दिखाइए|दिखा दो)/,
];

const PREFERENCES: readonly { prefer: RegeneratePreference; words: readonly RegExp[] }[] = [
  {
    prefer: 'lower_cost',
    words: [
      /\b(more )?affordable\b/,
      /\bcheaper\b|\bcheap\b|\bless expensive\b|\blow(er)?[- ]cost\b|\bwithin (my )?budget\b/,
      /\bsave (some )?money\b|\bsmaller home to build\b/,
      /\bkam\s+(kharch|kharche|kharcha|kharchey|budget|paise)\w*/,
      /\bsasta\b|\bsasti\b|\bsaste\b/,
      /कम\s*(खर्च|खर्चे|बजट)|सस्ता|सस्ती/,
    ],
  },
  {
    prefer: 'bigger_living',
    words: [
      /\b(bigger|larger|big|large|spacious|wider|more spacious)\s+(living|hall|drawing|lounge)(\s+room)?\b/,
      /\b(living|hall|drawing)(\s+room)?\s+(is\s+)?(bigger|larger|more spacious)\b/,
      /\b(bada|badi|bade)\s+(hall|living|drawing)\b|\b(hall|living)( room)? (bada|badi)\b/,
      /(बड़ा|बड़ी|बड़े)\s*(हॉल|लिविंग|बैठक)|(हॉल|लिविंग|बैठक)\s*(बड़ा|बड़ी)/,
    ],
  },
  {
    prefer: 'more_light',
    words: [
      /\b(more|better|lots of)\s+(natural\s+)?(light|daylight|sunlight|sun)\b/,
      /\bbrighter\b|\bmore windows\b/,
      /\b(zyada|jyada|acchi|achhi)\s+(roshni|light|dhoop|ujala)\b|\broshni\b/,
      /(ज़्यादा|ज्यादा|अच्छी)?\s*(रोशनी|उजाला|धूप)/,
    ],
  },
  {
    prefer: 'more_storage',
    words: [
      /\bmore (storage|cupboards?|wardrobes?|store room)\b/,
      /\b(zyada|jyada) (storage|almari|almirah)\b/,
      /(ज़्यादा|ज्यादा)\s*(स्टोरेज|अलमारी)/,
    ],
  },
  {
    prefer: 'bedroom_privacy',
    words: [
      /\bprivacy\b|\bprivate bedrooms?\b|\bbedrooms? (more )?private\b/,
      /\bprivacy chahiye\b/,
      /प्राइवेसी|निजता/,
    ],
  },
  {
    prefer: 'vastu',
    words: [
      /\b(follow|follows|following|as per|according to|with|per|by)\s+vaa?stu\b/,
      /\bvaa?stu\s+(compliant|friendly|wala|wali|ke hisab se|ke anusar)\b/,
      /^vaa?stu$/,
      /वास्तु/,
    ],
  },
];

/** "Make the living room bigger": an edit of the current plan (BF-072), not new designs. */
const EDIT: readonly RegExp[] = [
  /\b(make|change|increase|enlarge|grow|expand|widen|extend|shrink|reduce)\b.{0,30}\b(living|hall|bedroom|kitchen|room|dining|bathroom|pooja|study)\b.{0,20}\b(bigger|larger|smaller|wider|narrower|longer|shorter)\b/,
  /\b(make|increase|enlarge|expand|widen|extend)\s+(the\s+)?(living|hall|bedroom|kitchen|dining|pooja|study)(\s+room)?\b/,
  /\b(living|hall|bedroom|kitchen)( room)? (ko )?(bada|badi|chhota|chota) (karo|kar do|kijiye)\b/,
];

/** Rooms a sentence can ask to keep ("keep the pooja room"). */
const KEEP_ROOMS: readonly { type: RoomType; word: RegExp }[] = [
  { type: 'pooja', word: /(pooja|puja|mandir|prayer)( room| ghar)?|पूजा( घर| कक्ष)?|मंदिर/ },
  { type: 'kitchen', word: /kitchen|rasoi|रसोई/ },
  { type: 'living', word: /living( room)?|hall|हॉल/ },
  { type: 'dining', word: /dining( room| area)?/ },
  { type: 'study', word: /study( room)?/ },
  { type: 'master_bedroom', word: /master bedroom|main bedroom/ },
  { type: 'balcony', word: /balcony/ },
  { type: 'foyer', word: /foyer|entrance lobby/ },
  { type: 'utility', word: /utility( room| area)?/ },
];

const KEEP_LEAD =
  /(keep|retain|don'?t (change|move|touch)|do not (change|move|touch)|leave)\s+(the\s+|my\s+)?/;
const KEEP_HINDI_TAIL = /\s*(waisa hi|wahi|same)?\s*(rakho|rakhiye|rakh do|rehne do|mat badlo)/;
const WALLS = /(outside|outer|external) walls?|बाहरी दीवार/;

/** The person's exact words for a part of the sentence (a substring of `text`, at most 120). */
function quoteFrom(text: string, re: RegExp): string | null {
  const m = re.exec(text.toLowerCase());
  if (!m) return null;
  const q = text.slice(m.index, m.index + m[0].length).trim();
  return q ? q.slice(0, 120) : null;
}

const whole = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 120);

/**
 * Reads a turn as a request for new designs, an edit in words, or nothing (null: the
 * requirements reader goes on). Call only when designs exist: before that, "a bigger living
 * room" is a requirement (the `large_living` priority).
 */
export function readRegenerate(text: string): RegenerateReading {
  const t = norm(text);
  if (!t) return null;
  const prefer = PREFERENCES.filter((p) => p.words.some((w) => w.test(t))).map((p) => p.prefer);
  const another = ANOTHER.some((r) => r.test(t));

  // "keep the pooja room ..." (English) or "pooja room rakho" (Hinglish), and the outside walls.
  const calls: PlanToolCall[] = [];
  for (const k of KEEP_ROOMS) {
    const en = new RegExp(`${KEEP_LEAD.source}(${k.word.source})`);
    const hi = new RegExp(`(${k.word.source})${KEEP_HINDI_TAIL.source}`);
    const q = quoteFrom(text, en) ?? quoteFrom(text, hi);
    if (q) calls.push({ name: 'add_lock', args: { what: { type: k.type }, quote: q } });
  }
  const walls =
    quoteFrom(text, new RegExp(`${KEEP_LEAD.source}(${WALLS.source})`)) ??
    quoteFrom(text, new RegExp(`(${WALLS.source})${KEEP_HINDI_TAIL.source}`));
  if (walls) calls.push({ name: 'add_lock', args: { what: 'outer_walls', quote: walls } });

  const edit = EDIT.some((r) => r.test(t)) && !another && !/\b(design|option|layout)s?\b/.test(t);
  if (edit)
    return {
      kind: 'edit',
      suggestion: /living|hall|drawing/.test(t)
        ? EDIT_SUGGESTION_BIGGER_LIVING
        : EDIT_SUGGESTION_OTHER,
    };

  // A keep alone ("keep the pooja room") is a lock, not new designs: BF-071 reads it.
  if (!another && !prefer.length) return null;
  const uniq = [...new Set(prefer)].slice(0, 3);
  calls.push({
    name: 'regenerate',
    args: { keep: [], prefer: uniq, quote: whole(text) },
  });
  return { kind: 'regenerate', calls, prefer: uniq };
}
