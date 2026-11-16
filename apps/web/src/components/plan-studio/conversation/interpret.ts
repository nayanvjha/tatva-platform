import {
  type HomeRequirements,
  InterpretResult,
  type RequirementField,
  type RequirementPatch,
  type RequirementQuote,
  type RequirementValueKey,
} from '@tatva/contracts';
import {
  type EditContext,
  emptyRequirements,
  interpretEdit,
  isVastuEditOfThisDesign,
  isVastuOutcomeQuestion,
  PREFERENCE_LABELS,
  readRegenerate,
  readRequirementsByGrammar,
  VASTU_VIEW_COPY,
} from '@tatva/design';
import { OPTIONS_COPY, fill } from '../options/copy';
import { CONV_COPY, CONV_SUGGESTIONS } from './copy';

/**
 * BF-021 (D-BF-0213, REVIEW): the rule-based interpreter of the beginner conversation, for first
 * sentences, later sentences and typed answers alike. It runs in the browser only and makes no
 * network call (BF-110 later puts a model behind the same `Interpret` interface). It calls BF-031's
 * `readRequirementsByGrammar(text, context.requirements)`, which builds requirements with
 * `unquoted: 'unknown'`: a plot the person did not give stays unknown, so the plot question fires;
 * nothing is ever assumed here. It returns a `requirements` result with a `RequirementPatch` (only
 * fields read from these words, each with its quote, so `mergeBriefDraft`'s quote gate and
 * `applyRequirementPatch` both hold) and `reader: 'rule'`, or `not_understood` with the three
 * home examples from `copy.md` as suggestions when nothing was read.
 */
export interface ConversationContext {
  /** What is known so far (empty requirements before the first sentence). */
  requirements: HomeRequirements;
  /**
   * BF-051: designs are on screen, so "show me another design", "a more affordable option" or
   * "a design with a bigger living room" ask for new designs (`regenerate`) before the
   * requirements reader reads them.
   */
  designs?: boolean;
  /**
   * BF-072: the design being edited (the Simple workspace). With it, edits in words ("make the
   * kitchen 2 ft bigger", "keep the pooja room") are read by `interpretEdit` after the regenerate
   * phrases and before the requirements reader.
   */
  edit?: EditContext;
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
  city: 'city',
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

/**
 * BF-051 (item 8): new designs in words, once designs exist. A `regenerate` (with an `add_lock`
 * first for "keep the pooja room and show me others") is a `commands` result; "make the living
 * room bigger" is an edit (BF-072), answered as not understood with one suggestion button.
 */
export function regenerateInterpret(text: string): InterpretResult | null {
  const r = readRegenerate(text);
  if (!r) return null;
  if (r.kind === 'edit')
    return { kind: 'not_understood', reader: 'rule', suggestions: [r.suggestion] };
  const what = r.prefer.map((p) => PREFERENCE_LABELS[p].toLowerCase()).join(', ');
  const parsed = InterpretResult.safeParse({
    kind: 'commands',
    reader: 'rule',
    commands: r.calls,
    summary: what
      ? fill(OPTIONS_COPY['regen.summary'], { what })
      : OPTIONS_COPY['regen.summary_plain'],
  });
  return parsed.success ? parsed.data : null;
}

/**
 * The same read, without the promise (tests and the reply text). BF-072 (D-BF-0726, REVIEW): one
 * interpreter with a fixed order: BF-051's regenerate phrases (once designs exist), then BF-072's
 * edit reader (when a design is being edited), then BF-021's requirement patterns; the first
 * result that is not `not_understood` wins. A refusal from the edit reader (injection, structural,
 * approval, guarantee) is never overridden by a later reader.
 */
export function ruleInterpretNow(text: string, context: ConversationContext): InterpretResult {
  // BF-193 requirement 12: what Vastu will bring (wealth, health, luck, a promise) is refused.
  if (isVastuOutcomeQuestion(text))
    return {
      kind: 'refusal',
      reader: 'rule',
      reason: 'guarantee',
      message: VASTU_VIEW_COPY.guarantee,
    };
  const edit = context.edit ? interpretEdit(text, context.edit) : null;
  if (edit?.kind === 'refusal') return edit;
  const regen = context.designs ? regenerateInterpret(text) : null;
  // BF-194 (D-BF-1946): "make it as per Vastu" on this design is a Vastu edit; asking for new
  // designs ("show me Vastu designs") stays BF-051's regenerate.
  const vastuEdit = edit !== null && isVastuEditOfThisDesign(text, edit);
  if (regen && regen.kind !== 'not_understood' && !vastuEdit) return regen;
  if (edit && edit.kind !== 'not_understood') return edit;
  const req = requirementsInterpret(text, context);
  if (req.kind !== 'not_understood') return req;
  return edit ?? regen ?? req;
}

function requirementsInterpret(text: string, context: ConversationContext): InterpretResult {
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
 * For `requirements` from another caller this is the plain list read from the words; the
 * conversation itself writes the understanding card's lines instead (BF-021).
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

/**
 * The fields the words named without a value (a bare "parking", BF-031 D-BF-0312), so the flow can
 * ask about them. Rule path only; a model reader (BF-110) reports none.
 */
export function readPending(text: string, before: HomeRequirements): RequirementField[] {
  try {
    return readRequirementsByGrammar(text, before).pending;
  } catch {
    return [];
  }
}

/** True when a patch carries a value for the asked field (a typed answer must fill it). */
export function patchFills(patch: RequirementPatch, field: RequirementField): boolean {
  const keys = (Object.keys(FIELD_OF) as RequirementValueKey[]).filter(
    (k) => FIELD_OF[k] === field,
  );
  return keys.some((k) => patch[k] !== undefined && patch[k] !== null);
}
