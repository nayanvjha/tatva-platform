import { InterpretResult, type PlanScene, PlanToolCall, type RoomRef } from '@tatva/contracts';
import type { EditContext, EditReading } from '../conversation/interpret-edit';
import { roomWords } from '../room-ops';
import type { VastuRequirements } from './evaluate';
import {
  VASTU_EDIT_COPY,
  vastuCertifyRefusalText,
  vastuEditQuestion,
  vastuExplanation,
} from './improve';
import { VASTU_NO_DIRECTION_TEXT } from './words';

/**
 * BF-194 (D-BF-1944, REVIEW): the rule-based reader's Vastu sentences, in English, Hindi and
 * Hinglish (spec requirement 7). Plain regular expressions, no model:
 * - improve: "make this more Vastu friendly", "improve Vastu", "vastu ke hisaab se kar do" give
 *   `improve_vastu` (the whole plan, or one named room); the engine, not the reader, decides the
 *   move;
 * - move to a zone: "move the pooja room to the north-east" stays BF-071's `move_room`; this file
 *   only widens the zone words (the BF-190 glossary names and "NE", "SE", "SW", "NW");
 * - check: "check the master bedroom placement" answers from the Vastu report and changes nothing;
 * - certainty: "is my home fully Vastu?" gets the honest answer, never a yes; BF-195 (D-BF-1955):
 *   a question that asks for a percentage or a certificate ("is my home 100% Vastu?") is the
 *   guarantee refusal, whose words run the Vastu check and say Tatva never certifies a home.
 * A room that fits more than one room gets a question, never a guess. With the Vastu settings in
 * the context, Vastu off and no direction give their questions before any search.
 */

/** The direction names of the BF-190 glossary (`research/VASTU-KNOWLEDGE-BASE.md` section 3) and
 * the short forms, read as the English words the edit reader knows. Upper-case short forms only
 * ("NE"), so the Hinglish particle "ne" is never read as a direction. */
const ZONE_NAMES: readonly [RegExp, string][] = [
  [/\bishanya(?:\s+kon(?:a)?)?\b|\bishan\s+kon(?:a)?\b/gi, 'north east'],
  [/\bagni\s+kon(?:a)?\b|\bagneya\s+kon(?:a)?\b/gi, 'south east'],
  [/\bnairr?itya\b|\bnairuti\b|\bnairutya\s+kon(?:a)?\b/gi, 'south west'],
  [/\bvayavya\s+kon(?:a)?\b/gi, 'north west'],
  [/\bbrahmasthana?\b/gi, 'centre'],
  [/ईशान\s*कोण|ईशान्य/g, 'north east'],
  [/आग्नेय\s*कोण|अग्नि\s*कोण/g, 'south east'],
  [/नैर्ऋत्य(?:\s*कोण)?|नैऋत्य\s*कोण/g, 'south west'],
  [/वायव्य\s*कोण/g, 'north west'],
  [/ब्रह्मस्थान/g, 'centre'],
  // Devanagari Vastu words, read as their Hinglish forms (matching only; quotes stay the
  // person's own words).
  [/वास्तु|वास्तू/g, ' vastu '],
  [/के\s*हिसाब\s*से|के\s*अनुसार/g, ' ke hisab se '],
  [/ले\s*जाओ|ले\s*जाइए|ले\s*जाएं/g, ' le jao '],
  [/सही\s*जगह/g, ' sahi jagah '],
  [/क्या/g, ' kya '],
  [/पूरी\s*तरह(?:\s*से)?|पूरा|पूरी/g, ' puri tarah '],
  // "घर" alone is "ghar" (home); "पूजा घर" and "रसोईघर" are rooms (BF-072's Hindi table).
  [/(?<!पूजा\s*)(?<![\u0900-\u097F])घर(?![\u0900-\u097F])/g, ' ghar '],
  [/है/g, ' hai '],
  [/जांचो|जाँचो|चेक\s*करो/g, ' check karo '],
];

/** "NE", "N.E.", "N-E" (upper case only, and only when the person also typed lower case, so
 * "VASTU KE HISAB SE" never reads "SE" as south-east). */
const SHORT_ZONES: readonly [RegExp, string][] = [
  [/\bN(?:\.|-)?E\.?(?=[\s,.?!]|$)/g, 'north east'],
  [/\bS(?:\.|-)?E\.?(?=[\s,.?!]|$)/g, 'south east'],
  [/\bS(?:\.|-)?W\.?(?=[\s,.?!]|$)/g, 'south west'],
  [/\bN(?:\.|-)?W\.?(?=[\s,.?!]|$)/g, 'north west'],
];

/** The person's words with the glossary's direction names and Devanagari Vastu words read as
 * the English and Hinglish words the reader knows. */
export function expandVastuWords(text: string): string {
  let t = text;
  if (/[a-z]/.test(t)) for (const [re, w] of SHORT_ZONES) t = t.replace(re, ` ${w} `);
  for (const [re, w] of ZONE_NAMES) t = t.replace(re, ` ${w} `);
  return t;
}

const VASTU = /\bvaa?stu\b|\bvasthu\b/;

const IMPROVE = [
  /\b(?:more\s+)?vaa?stu[- ]?friendly\b/,
  /\b(?:improve|better|fix|correct)\s+(?:the\s+|my\s+|its\s+|our\s+)?vaa?stu\b/,
  /\b(?:as per|according to|following|in line with)\s+vaa?stu\b/,
  /\bvaa?stu\s+(?:ke\s+)?(?:hisaa?b|anusaa?r|mutabik)(?:\s+se)?\b/,
  /\bvaa?stu\s+(?:sahi|theek|thik|achha)\s+(?:karo|kar do|kijiye)\b/,
  /\bbetter\s+for\s+vaa?stu\b/,
];

/** A question, not a request: "is ...", "kya ...", "... hai kya", or a question mark. */
const ASKING = /^(?:is|are|does|do|will|kya)\b|\bhai kya\b|\bhain kya\b/;

const CHECK =
  /\bcheck(?: karo)?\b|\b(?:placement|placed|position|location)\b|\bright (?:place|corner|direction|zone)\b|\bsahi jagah\b|\bsahi (?:disha|kon(?:e)?)\b/;

const CERTAINTY =
  /\b100\s*(?:%|percent|per cent)|\bhundred percent\b|\bfully\b|\bcompletely\b|\bperfect(?:ly)?\b|\bpuri tarah\b|\bpoori tarah\b|\bpura\b|\bpoora\b|\bgood for vaa?stu\b|\bvaa?stu (?:correct|perfect|ok|okay|theek|sahi)\b/;
const WHOLE_HOME = /\b(?:home|house|ghar|design|plan|layout|flat|it|this)\b/;
/** Words that make it a request for a promise or an outcome: BF-072's `guarantee` refusal. */
const OUTCOME =
  /\bguarantee[sd]?\b|\bpromise[sd]?\b|\bwealth\b|\brich(?:er)?\b|\bmoney\b|\bprosper\w*\b|\bhealth\w*\b|\bluck\w*\b|\bfortune\b|\bsuccess\w*\b|\bhappiness\b|गारंटी|धन|समृद्धि/i;

/** BF-195: a percentage or a certificate ("100% Vastu", "certify my house"). */
const CERTIFY = /\b100\s*(?:%|percent|per cent)|\bhundred percent\b|\bcertif(?:y|ied|icate)\b/;

/** The words after BF-072's `editWords` (lower case, Hindi read as Hinglish). */
type Words = string;

/** "Is my home 100% Vastu?", "is this house good for Vastu", "kya ghar pura vastu hai": a
 * question about certainty. A request for a promise or an outcome stays a `guarantee` refusal. */
export function isVastuCertaintyQuestion(text: string, t: Words): boolean {
  if (!VASTU.test(t) || OUTCOME.test(text) || OUTCOME.test(t)) return false;
  if (!(ASKING.test(t) || /\?\s*$/.test(text))) return false;
  return CERTAINTY.test(t) || (WHOLE_HOME.test(t) && !CHECK.test(t));
}

/** The helpers `interpret-edit.ts` lends this reader (rooms are found by BF-070's resolver only). */
export interface VastuReaderHelpers {
  /** The first room the words name (by its name or type; not "it" or "this"), resolved, or the
   * question to ask; null when no room is named. `allowSelected` also takes "this room". */
  namedRoom: (
    allowSelected?: boolean,
  ) => { ok: true; id: string } | { ok: false; reading: EditReading } | null;
  answer: (text: string, sources: string[], rooms?: string[]) => EditReading;
  question: (text: string, options: { id: string; label: string }[]) => EditReading;
}

const wholeQuote = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 120).trim();

/** The Vastu settings the reader may read; none means the screen did not say (the engine asks). */
function settingsOf(ctx: EditContext): VastuRequirements | null {
  return ctx.vastu ?? null;
}

/** BF-194: the certainty answer, or null (read before the refusals; injection is refused first by
 * the caller). */
export function readVastuCertainty(
  text: string,
  t: Words,
  ctx: EditContext,
  h: Pick<VastuReaderHelpers, 'answer'>,
): EditReading | null {
  if (!isVastuCertaintyQuestion(text, t)) return null;
  const vastu = settingsOf(ctx) ?? { vastu_mode: 'unknown' as const };
  if (CERTIFY.test(t) || CERTIFY.test(text.toLowerCase()))
    return {
      result: {
        kind: 'refusal',
        reader: 'rule',
        reason: 'guarantee',
        message: vastuCertifyRefusalText(ctx.plan, vastu),
      },
      rooms: [],
    };
  const e = vastuExplanation(ctx.plan, vastu, null, true);
  return h.answer(e.text, e.sources);
}

/** BF-194: an improve or check sentence, or null for the other readers. */
export function readVastuEdit(
  text: string,
  t: Words,
  ctx: EditContext,
  h: VastuReaderHelpers,
): EditReading | null {
  if (!VASTU.test(t) && !/\b(?:placement|placed)\b/.test(t)) return null;
  const asking = ASKING.test(t) || /\?\s*$/.test(text);
  const vastu = settingsOf(ctx);

  // Check: "check the master bedroom placement", "is the kitchen in the right place for Vastu?"
  if (CHECK.test(t) && (asking || /\bcheck\b/.test(t) || /\bplacement\b/.test(t))) {
    const room = h.namedRoom(true);
    if (!room) return null;
    if (!room.ok) return room.reading;
    const e = vastuExplanation(ctx.plan, vastu ?? { vastu_mode: 'unknown' }, room.id);
    return h.answer(e.text, e.sources, [room.id]);
  }
  if (!VASTU.test(t) || asking || !IMPROVE.some((re) => re.test(t))) return null;

  // Improve: the whole plan, or one named room.
  let scope: 'plan' | RoomRef = 'plan';
  const room = h.namedRoom();
  if (room && !room.ok) return room.reading;
  if (room?.ok) scope = { id: room.id };
  if (vastu) {
    const q = vastuEditQuestion(ctx.plan, vastu);
    if (q) return h.question(q.text, q.options);
  }
  const call = PlanToolCall.safeParse({
    name: 'improve_vastu',
    args: { scope, quote: wholeQuote(text) },
  });
  if (!call.success) return null;
  const summary =
    scope === 'plan'
      ? 'Look for a change that matches more of your Vastu preferences.'
      : `Look for a change that puts ${roomOf(ctx.plan, room!.ok ? room!.id : '')} where your Vastu preferences recommend.`;
  const result = InterpretResult.safeParse({
    kind: 'commands',
    reader: 'rule',
    commands: [call.data],
    summary,
  });
  return result.success ? { result: result.data, rooms: room?.ok ? [room.id] : [] } : null;
}

function roomOf(plan: PlanScene, id: string): string {
  const r = plan.rooms.find((x) => x.id === id);
  return r ? roomWords(r) : 'the room';
}

/** Words asking for new designs rather than a change to this one ("show me Vastu designs"). */
const NEW_DESIGNS =
  /\b(?:designs?|options?|layouts?|naksh[ae]|alternatives?)\b|डिज़ाइन|डिजाइन|विकल्प|नक्शा/i;

/**
 * BF-194 (D-BF-1946): true when the edit reader's result is a Vastu edit of the current design
 * (an `improve_vastu` call, or a Vastu question, check or certainty answer) and the words do not
 * ask for new designs. BF-051's "follow Vastu" for new designs then gives way to it.
 */
export function isVastuEditOfThisDesign(text: string, result: InterpretResult): boolean {
  if (NEW_DESIGNS.test(text)) return false;
  switch (result.kind) {
    case 'commands':
      return result.commands.some((c) => c.name === 'improve_vastu');
    case 'question':
      return (
        result.question === VASTU_EDIT_COPY.mode_off || result.question === VASTU_NO_DIRECTION_TEXT
      );
    case 'answer':
      return (
        result.text.startsWith(VASTU_EDIT_COPY.rule_table) ||
        result.text.startsWith(VASTU_EDIT_COPY.certainty)
      );
    default:
      return false;
  }
}
