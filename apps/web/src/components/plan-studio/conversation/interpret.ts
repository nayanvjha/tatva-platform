import {
  type HomeRequirements,
  InterpretResult,
  type RequirementField,
  type RequirementQuote,
  type RequirementValueKey,
} from '@tatva/contracts';
import { emptyRequirements, readRequirementsByGrammar } from '@tatva/design';
import { CONV_COPY, CONV_SUGGESTIONS } from './copy';

/**
 * BF-020 (D-BF-0203, REVIEW): the interim interpreter, until BF-021 adds the question flow and
 * BF-110 wires a model behind the same interface. It runs in the browser only and makes no
 * network call. It uses BF-031's `readRequirementsByGrammar` (merged) and returns a
 * `requirements` result with `reader: 'rule'`, or `not_understood` with the home examples as
 * suggestions when nothing was read.
 */
export interface ConversationContext {
  /** What is known so far (empty requirements before the first sentence). */
  requirements: HomeRequirements;
}

export type Interpret = (text: string, context: ConversationContext) => Promise<InterpretResult>;

/** The requirement field each patch value belongs to (as `applyRequirementPatch` reads it). */
const FIELD_OF: Record<RequirementValueKey, RequirementField> = {
  home: 'home',
  plot: 'plot',
  plot_area: 'plot_area',
  facing: 'facing',
  north: 'north',
  floors: 'floors',
  floor_programme: 'floors',
  stair: 'floors',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  attached_baths: 'attached_baths',
  kitchen: 'kitchen',
  extras: 'extras',
  priorities: 'priorities',
  parking_cars: 'parking_cars',
  elder_bedroom_ground: 'elder_bedroom_ground',
  vastu_mode: 'vastu_mode',
  vastu_preferences: 'vastu_mode',
  units: 'units',
  budget: 'budget',
  wishes: 'wishes',
};

const notUnderstood = (): InterpretResult => ({
  kind: 'not_understood',
  reader: 'rule',
  suggestions: [...CONV_SUGGESTIONS],
});

export function ruleInterpret(
  text: string,
  context: ConversationContext,
): Promise<InterpretResult> {
  return Promise.resolve(ruleInterpretNow(text, context));
}

/** The same read, without the promise (tests and the reply text). */
export function ruleInterpretNow(text: string, context: ConversationContext): InterpretResult {
  const before = context.requirements;
  const after = readRequirementsByGrammar(text, before).requirements;
  const changed: { field: RequirementField; quote: string }[] = [];
  for (const [f, src] of Object.entries(after.sources)) {
    const field = f as RequirementField;
    if (src?.kind !== 'said') continue;
    const was = before.sources[field];
    if (was && JSON.stringify(was) === JSON.stringify(src)) continue;
    changed.push({ field, quote: src.quote });
  }
  // Words kept only as a wish are not a reading: nothing was understood.
  if (!changed.some((c) => c.field !== 'wishes')) return notUnderstood();

  const fields = new Set(changed.map((c) => c.field));
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(FIELD_OF) as RequirementValueKey[]) {
    if (!fields.has(FIELD_OF[key])) continue;
    const v = after[key];
    if (v !== undefined) patch[key] = v;
  }
  const quotes: RequirementQuote[] = changed.slice(0, 20);
  const parsed = InterpretResult.safeParse({
    kind: 'requirements',
    reader: 'rule',
    patch: { ...patch, quotes },
    quotes: quotes.map((q) => q.quote),
  });
  return parsed.success ? parsed.data : notUnderstood();
}

/**
 * The words of Tatva's reply for a result (the turn's `text`; the label is added on screen).
 * For `requirements` this is the plain list of everything understood so far (BF-021 replaces it
 * with the understanding card).
 */
export function replyText(
  result: InterpretResult,
  personText: string,
  before: HomeRequirements,
): string {
  switch (result.kind) {
    case 'requirements': {
      const lines =
        result.reader === 'rule'
          ? readRequirementsByGrammar(personText, before).understood
          : result.quotes;
      return lines.join('\n').slice(0, 2_000);
    }
    case 'question':
      return result.question;
    case 'refusal':
      return result.message;
    case 'not_understood':
      return CONV_COPY['not_understood.title'];
    case 'commands':
      return result.summary;
    case 'answer':
      return result.text;
  }
}

export const startRequirements = (): HomeRequirements => emptyRequirements();
