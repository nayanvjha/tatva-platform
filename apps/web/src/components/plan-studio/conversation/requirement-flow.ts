import { HomeRequirements, RequirementField, type RequirementSource } from '@tatva/contracts';
import { type PlannedQuestion, planQuestions } from '@tatva/design';
import { z } from 'zod';

/**
 * BF-021 (D-BF-0210, REVIEW): the requirement conversation's flow, a pure module. After every
 * step the conversation asks `nextStep` what comes next: the next essential question from BF-031's
 * `planQuestions` (plot, floors, bedrooms, parking after a bare "parking", facing with Vastu or a
 * light wish), `ready` when nothing essential is missing, `cap_reached` after four questions, or
 * `blocked` while the plot is unknown and cannot be asked again (the person said "I'm not sure", or
 * the plot question was already used). The plot is never assumed, so "Make my designs" waits for
 * it. The cap of four is the target in `04` section 1, a proposal to be tested in BF-171, not a
 * measured result.
 */
export const QUESTION_CAP = 4;

export interface FlowState {
  requirements: HomeRequirements;
  /** Fields a question was shown for, in order. */
  asked: readonly RequirementField[];
  /** Fields the person answered "I'm not sure" to. */
  notSure: readonly RequirementField[];
  /** Fields named without a value (a bare "parking", BF-031). */
  pending: readonly RequirementField[];
  /** Questions shown in this conversation. */
  questionsAsked: number;
}

export type FlowStep =
  | { kind: 'question'; question: PlannedQuestion }
  | { kind: 'ready' }
  | { kind: 'cap_reached' }
  | { kind: 'blocked'; reason: 'plot' };

export function nextStep(state: FlowState): FlowStep {
  const req = state.requirements;
  const plotUnknown = req.plot === null;
  if (plotUnknown && state.notSure.includes('plot')) return { kind: 'blocked', reason: 'plot' };
  const question = planQuestions(req, {
    asked: [...state.asked],
    notSure: [...state.notSure],
    pending: [...state.pending],
  });
  if (question && state.questionsAsked < QUESTION_CAP) return { kind: 'question', question };
  if (plotUnknown) return { kind: 'blocked', reason: 'plot' };
  return question ? { kind: 'cap_reached' } : { kind: 'ready' };
}

/**
 * What the conversation keeps between steps, saved with the draft (`draft-store.ts`) so a reload
 * resumes at the same question. `open` is the field of the question waiting for an answer;
 * `readySaid` stops "I have what I need to start" from repeating; `confirmed` is the confirm step.
 */
export const RequirementFlowDraft = z
  .object({
    asked: z.array(RequirementField).max(40),
    notSure: z.array(RequirementField).max(40),
    pending: z.array(RequirementField).max(40),
    questionsAsked: z.number().int().min(0).max(QUESTION_CAP),
    open: RequirementField.nullable(),
    readySaid: z.boolean(),
    confirmed: z.boolean(),
  })
  .strict();
export type RequirementFlowDraft = z.infer<typeof RequirementFlowDraft>;

export const emptyFlow = (): RequirementFlowDraft => ({
  asked: [],
  notSure: [],
  pending: [],
  questionsAsked: 0,
  open: null,
  readySaid: false,
  confirmed: false,
});

export const flowState = (
  requirements: HomeRequirements,
  flow: RequirementFlowDraft,
): FlowState => ({
  requirements,
  asked: flow.asked,
  notSure: flow.notSure,
  pending: flow.pending,
  questionsAsked: flow.questionsAsked,
});

/** True when the person gave the field (said or answered) and it has a value. */
export function isGiven(req: HomeRequirements, field: RequirementField): boolean {
  const kind = req.sources[field]?.kind;
  if (kind !== 'said' && kind !== 'answered') return false;
  const v = (req as Record<string, unknown>)[field];
  return v !== null && v !== undefined && v !== 'unknown';
}

/** The pending fields with new ones added, keeping only those still without a value. */
export function mergePending(
  was: readonly RequirementField[],
  added: readonly RequirementField[],
  req: HomeRequirements,
): RequirementField[] {
  return [...new Set([...was, ...added])].filter(
    (f) => (req as Record<string, unknown>)[f] === null,
  );
}

const ASSUMED: RequirementSource = { kind: 'assumed', quote: null };

/** The requirements with values set as "Tatva assumed", or unchanged if they would be invalid. */
function assume(
  req: HomeRequirements,
  field: RequirementField,
  values: Partial<HomeRequirements>,
): HomeRequirements {
  const next = { ...req, ...values, sources: { ...req.sources, [field]: ASSUMED } };
  return HomeRequirements.safeParse(next).success ? (next as HomeRequirements) : req;
}

const MAX_BATHROOMS = 4;

/**
 * D-BF-0212 (REVIEW): the defaults for fields the conversation never asks, each marked "Tatva
 * assumed" so the card says so: a house on its own plot when the home kind is not said (BF-031
 * D-BF-0311), a closed kitchen, as many bathrooms as bedrooms up to four (an engineering default,
 * an estimate, not a measured figure), one floor for a flat, and the units the person's words
 * used (feet and inches when none). Budget and the Vastu mode are never assumed: they stay "Not
 * known yet". The plot, the floors of a house, the bedrooms, parking and facing are never assumed
 * here (they are asked). A value the person said or answered is never replaced. Pure.
 */
export function withDefaults(req: HomeRequirements): HomeRequirements {
  let r = req;
  const free = (f: RequirementField) => {
    const kind = r.sources[f]?.kind;
    return kind !== 'said' && kind !== 'answered';
  };
  if (r.home === null && free('home')) r = assume(r, 'home', { home: 'independent_house' });
  if (r.kitchen === null && free('kitchen')) r = assume(r, 'kitchen', { kitchen: 'closed' });
  if (r.bedrooms !== null && free('bathrooms')) {
    const n = Math.min(r.bedrooms, MAX_BATHROOMS);
    if (r.bathrooms !== n || !r.sources.bathrooms) r = assume(r, 'bathrooms', { bathrooms: n });
  }
  if (r.home === 'apartment' && r.floors === null && free('floors'))
    r = assume(r, 'floors', { floors: { count: 1, layout: 'single' } });
  if (!r.sources.units) r = assume(r, 'units', { units: r.units });
  return r;
}

/** The engineering default for a bedroom count when the person is not sure (an estimate). */
export const NOT_SURE_BEDROOMS = 2;

/**
 * "I'm not sure" to a question that is not blocking: floors become one floor and bedrooms two,
 * both "Tatva assumed" (D-BF-0212). Parking and facing stay "Not known yet": Tatva never guesses
 * them (facing drives Vastu and sun checks; a bare "parking" is never one car). Pure.
 */
export function applyNotSure(req: HomeRequirements, field: RequirementField): HomeRequirements {
  if (isGiven(req, field)) return req;
  if (field === 'floors') return assume(req, 'floors', { floors: { count: 1, layout: 'single' } });
  if (field === 'bedrooms')
    return withDefaults(assume(req, 'bedrooms', { bedrooms: NOT_SURE_BEDROOMS }));
  return req;
}
