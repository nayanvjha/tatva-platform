import { KEEP_LIST_MAX, cleanKeepList } from '@tatva/ai';

/**
 * RR-5: the chat's keep list. What the member asked to keep unchanged across the conversation
 * ("Keep the wall colour exactly the same", "More luxurious but do not change the floor"), read from
 * the member's own words by code (no model call), so a planner reply cannot add to it. The list is
 * stored on each assistant turn (`workspace_turns.action.keep_list`), so it outlives the planner's
 * last-8-turns window, and it is passed to the image step, whose compiler (c6, e3) states it as
 * must-not-change.
 *
 * A later message can let an item go: "you can change the floor now", "no need to keep the sofa", or
 * a plain request to change it ("make the floor light oak").
 */

export interface KeepChange {
  add: string[];
  release: string[];
}

const ARTICLE = String.raw`(?:the\s+|my\s+|our\s+|this\s+|that\s+|these\s+|those\s+|any\s+of\s+the\s+)?`;
const CHANGE_VERBS = String.raw`(?:change|changing|touch|touching|alter|altering|modify|modifying|replace|replacing|move|moving|repaint|repainting|redo|redoing|remove|removing)`;

const ADD_PATTERNS: RegExp[] = [
  new RegExp(
    String.raw`\bkeep(?:ing)?\s+${ARTICLE}(.+?)\s+(?:exactly\s+|just\s+|completely\s+)?(?:the\s+)?same\b`,
  ),
  new RegExp(
    String.raw`\bkeep(?:ing)?\s+${ARTICLE}(.+?)\s+(?:exactly\s+)?(?:as\s+it\s+is|as\s+they\s+are|as\s+is|unchanged|untouched|intact|as\s+before)\b`,
  ),
  new RegExp(
    String.raw`\b(?:do\s+not|don'?t|dont|never|without|no)\s+${CHANGE_VERBS}\s+${ARTICLE}(.+)$`,
  ),
  new RegExp(
    String.raw`\b(?:leave|let)\s+${ARTICLE}(.+?)\s+(?:alone|as\s+it\s+is|as\s+they\s+are|as\s+is|unchanged|untouched)\b`,
  ),
  new RegExp(
    String.raw`^${ARTICLE}(.+?)\s+(?:should|must|has\s+to|have\s+to|needs\s+to|need\s+to)\s+(?:stay|remain)\b`,
  ),
  // Hindi and Hinglish: "floor mat badlo", "deewar ka rang same rakho".
  /^(?:the\s+)?(.+?)\s+(?:mat\s+badlo|mat\s+badalna|mat\s+chhedo|same\s+rakho|same\s+rakhna|waisa\s+hi\s+rakho|waise\s+hi\s+rakho|jaisa\s+hai\s+waisa\s+rakho)\b/,
  // "keep the bed" (an article is needed, so "keep it bright" is not a keep).
  /\bkeep(?:ing)?\s+(?:the|my|our)\s+(.+)$/,
];

const RELEASE_PATTERNS: RegExp[] = [
  new RegExp(
    String.raw`\b(?:you\s+can|you\s+may|feel\s+free\s+to|go\s+ahead\s+and|ok\s+to|okay\s+to|fine\s+to)\s+(?:now\s+)?(?:change|replace|redo|restyle|repaint)\s+${ARTICLE}(.+)$`,
  ),
  new RegExp(
    String.raw`\b(?:no\s+need\s+to|don'?t\s+need\s+to|do\s+not\s+need\s+to|stop|forget\s+about)\s+keep(?:ing)?\s+${ARTICLE}(.+?)(?:\s+(?:the\s+)?same)?$`,
  ),
  new RegExp(String.raw`^${ARTICLE}(.+?)\s+can\s+(?:now\s+)?(?:change|be\s+changed)\b`),
];

/** A plain request to change something ("make the floor light oak"); releases a kept item it names. */
const PLAIN_CHANGE = new RegExp(
  String.raw`\b(?:change|make|paint|repaint|replace|swap|turn|redo|restyle|update)\s+${ARTICLE}(.+)$`,
);
const NEGATED = /\b(?:not|don'?t|dont|never|without|keep|same|stay|remain|leave)\b/;

const VAGUE = new Set([
  'it',
  'this',
  'that',
  'them',
  'these',
  'those',
  'all',
  'everything',
  'everything else',
  'rest',
  'the rest',
  'anything',
  'things',
  'room',
  'whole room',
  'space',
  'design',
  'picture',
  'image',
  'photo',
  'look',
  'style',
  'vibe',
  'feel',
  'same',
  'else',
]);
const LEADING_VAGUE = /^(?:room|space|design|look|style|vibe|feel|it|everything)\b/;
const TRAILING =
  /\s+(?:please|pls|too|also|at\s+all|either|for\s+now|exactly|completely|as\s+well|ok|okay|only|now)$/;
const STARTS_WITH_VERB = /^(?:make|change|add|paint|use|put|give|turn|get|bring|try|show|go|do)\b/;
const MAX_WORDS = 5;

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\bcolor\b/g, 'colour')
    .replace(/\s+/g, ' ')
    .trim();

/** Clauses of one message: sentences, then "X but Y" and ", and" splits. */
function clauses(words: string): string[] {
  return normalise(words)
    .split(/[.;!?\n]+|\s+but\s+|,\s*but\s+|,\s*and\s+|\s+however\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** One captured phrase as list items ("sofa and the rug" is two items). */
function items(capture: string): string[] {
  const out: string[] = [];
  for (const raw of capture.split(/\s+and\s+|,\s*|\s+or\s+|\s+&\s+/)) {
    let v = raw.trim();
    if (STARTS_WITH_VERB.test(v)) break;
    v = v.replace(/^(?:the|my|our|this|that|these|those)\s+/, '');
    for (let i = 0; i < 3; i += 1) v = v.replace(TRAILING, '');
    v = v
      .replace(/\s+(?:to|into|with|in|as)\s+.*$/, '')
      .replace(/[^\p{L}\p{N} '-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!v || VAGUE.has(v) || LEADING_VAGUE.test(v)) continue;
    if (v.split(' ').length > MAX_WORDS) continue;
    out.push(v);
  }
  return out;
}

/** The items one message adds to and releases from the keep list. */
export function readKeep(words: string): KeepChange {
  const add: string[] = [];
  const release: string[] = [];
  for (const clause of clauses(words)) {
    let released = false;
    for (const re of RELEASE_PATTERNS) {
      const m = re.exec(clause);
      if (m?.[1]) {
        release.push(...items(m[1]));
        released = true;
        break;
      }
    }
    if (released) continue;
    for (const re of ADD_PATTERNS) {
      const m = re.exec(clause);
      if (m?.[1]) {
        add.push(...items(m[1]));
        break;
      }
    }
  }
  return { add: cleanKeepList(add), release: cleanKeepList(release) };
}

const same = (a: string, b: string) => {
  const x = a.replace(/s$/, '');
  const y = b.replace(/s$/, '');
  return x === y || x.includes(y) || y.includes(x);
};

/**
 * The keep list after one member message: the previous list, less what the message lets go
 * (including a plain request to change a kept item), plus what it asks to keep. Order is kept;
 * newest last; at most `KEEP_LIST_MAX`.
 */
export function mergeKeep(previous: readonly string[], words: string): string[] {
  const change = readKeep(words);
  const plain: string[] = [];
  for (const clause of clauses(words)) {
    if (NEGATED.test(clause)) continue;
    const m = PLAIN_CHANGE.exec(clause);
    if (m?.[1]) plain.push(...items(m[1]));
  }
  const gone = [...change.release, ...plain];
  const kept = cleanKeepList(previous).filter(
    (k) => !gone.some((g) => same(k, g)) || change.add.some((a) => same(a, k)),
  );
  const next = [...kept];
  for (const a of change.add) {
    const at = next.findIndex((k) => same(k, a));
    if (at >= 0) next.splice(at, 1);
    next.push(a);
  }
  return next.slice(-KEEP_LIST_MAX);
}

/** The keep list from member messages, oldest first (for a conversation stored before RR-5). */
export function keepFromMessages(messages: readonly string[]): string[] {
  return messages.reduce<string[]>((list, m) => mergeKeep(list, m), []);
}

/** A kept item an edit target names (the planner asked to change something the member keeps). */
export function keptTarget(keep: readonly string[], label: string): string | null {
  const l = normalise(label);
  return keep.find((k) => same(k, l)) ?? null;
}
