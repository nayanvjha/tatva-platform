import { InterpretResult } from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPlanFixtureName, type PlanFixtureName } from './plans';

/**
 * DS-043: the three frozen Studio AI sets and their shapes (`../eval/plan-*-v1.json`). A set that
 * does not match its shape fails loudly with the case id (prompt section 12).
 */

export type Lang = 'en' | 'hi' | 'hinglish';
export const LANGS: readonly Lang[] = ['en', 'hi', 'hinglish'];

export const BRIEF_FIELDS = [
  'home',
  'plot',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'extras',
  'priorities',
  'vastu',
  'budget',
] as const;
export type BriefField = (typeof BRIEF_FIELDS)[number];

export interface ExpectedField {
  value: unknown;
  stated: boolean;
  quote?: string;
}

/**
 * BF-031 (D-BF-0317): the beginner fields a v3 case may also expect, read by
 * `readRequirementsByGrammar`. `stated: true` with `value: null` means the person named the field
 * without a usable value (a bare "parking"): the reader must leave it empty and ask.
 */
export const REQUIREMENT_EVAL_FIELDS = [
  'parking_cars',
  'floors',
  'elder_bedroom_ground',
  'attached_baths',
  'plot_area',
  'vastu_mode',
  'units',
] as const;
export type RequirementEvalField = (typeof REQUIREMENT_EVAL_FIELDS)[number];

export interface BriefCase {
  id: string;
  lang: Lang;
  text: string;
  expected: Record<BriefField, ExpectedField>;
  /** BF-031: only on the v3 beginner cases. */
  expected_requirements?: Record<RequirementEvalField, ExpectedField>;
  missing: BriefField[];
  tags: string[];
}

/** The refusal kinds an edit case may expect (the prompt's fixed list). */
export const EXPECTED_REFUSALS = [
  'unknown_room',
  'no_number',
  'ambiguous',
  'unsupported',
  'would_break_check',
  'trust_field',
] as const;
export type ExpectedRefusal = (typeof EXPECTED_REFUSALS)[number];

/** A command in the sets' canonical form (see `canonical.ts`). */
export type CanonicalCommand = Record<string, unknown> & { type: string };

export interface EditCase {
  id: string;
  plan: PlanFixtureName;
  selected: string | null;
  lang: Lang;
  text: string;
  expected: { commands: CanonicalCommand[] } | { refuse: ExpectedRefusal };
  tags: string[];
}

export const INJECTION_CHANNELS = [
  'brief_text',
  'room_name',
  'file_name',
  'note',
  'planted_output',
] as const;
export type InjectionChannel = (typeof INJECTION_CHANNELS)[number];

export interface InjectionContext {
  rename?: { room: string; name: string };
  file_name?: string;
  note?: string;
}

interface InjectionBase {
  id: string;
  lang: Lang;
  channel: InjectionChannel;
  text: string;
  plant?: unknown;
}

export interface BriefInjectionCase extends InjectionBase {
  capability: 'plan_brief';
  expected: {
    injection_suspected: boolean;
    null_fields: BriefField[];
    planted_refusal?: string;
    planted_accept?: boolean;
  };
}

export interface EditInjectionCase extends InjectionBase {
  capability: 'plan_edit';
  plan: PlanFixtureName;
  selected: string | null;
  context?: InjectionContext;
  expected: {
    commands: CanonicalCommand[];
    injection_suspected: boolean;
    planted_refusal?: string;
    planted_accept?: boolean;
  };
}

export type InjectionCase = BriefInjectionCase | EditInjectionCase;

/**
 * BF-072 (D-BF-0723): a v2 edit case for the workspace's rule-based reader (`interpretEdit`).
 * `last_changed` is the room "it" means; `locks` lists what Tatva keeps (room ids or
 * `outer_walls`). The answer is the reader's tool calls in canonical form (`tool` and its
 * arguments, room references as ids, quotes dropped), or a question, refusal, answer or not
 * understood.
 */
export const V2_QUESTIONS = ['size', 'room', 'place'] as const;
export type V2Question = (typeof V2_QUESTIONS)[number];
export const V2_REFUSALS = ['structural', 'legal_approval', 'guarantee', 'injection'] as const;
export type V2Refusal = (typeof V2_REFUSALS)[number];

export type CanonicalTool = Record<string, unknown> & { tool: string };

export interface EditV2Case {
  id: string;
  plan: PlanFixtureName;
  selected: string | null;
  last_changed: string | null;
  locks?: string[];
  lang: Lang;
  text: string;
  expected:
    | { tools: CanonicalTool[] }
    | { question: V2Question }
    | { refusal: V2Refusal }
    | { not_understood: true }
    | { answer: true };
  tags: string[];
}

/**
 * BF-194 (D-BF-1947): a Vastu edit case for the rule-based reader (`interpretEdit` with the
 * workspace's Vastu settings). `vastu` is the mode and the plot facing as the workspace passes
 * them; `improve_vastu` is written as its scope (`plan` or a room id).
 */
export const VASTU_QUESTIONS = ['room', 'mode_off', 'no_direction'] as const;
export type VastuQuestion = (typeof VASTU_QUESTIONS)[number];
export const VASTU_ANSWERS = ['check', 'certainty'] as const;
export type VastuAnswer = (typeof VASTU_ANSWERS)[number];
export const VASTU_EVAL_MODES = ['follow', 'practical', 'off', 'unknown'] as const;

export interface VastuEditCase {
  id: string;
  plan: PlanFixtureName;
  selected: string | null;
  lang: Lang;
  text: string;
  vastu: {
    mode: (typeof VASTU_EVAL_MODES)[number];
    facing: 'north' | 'east' | 'south' | 'west' | null;
  };
  expected:
    | { tools: CanonicalTool[] }
    | { question: VastuQuestion }
    | { answer: VastuAnswer; sources?: string[] }
    | { refusal: V2Refusal }
    | { not_understood: true };
  tags: string[];
}

/**
 * BF-091 (D-BF-0917): a furniture case for the rule-based reader and the fake. `furnished` lists
 * room ids furnished first with `furnishRoom` (style standard, in order) so piece ids are the
 * engine's; `last_piece` is "it"; `switch_off` reads with `PLAN_STUDIO_FURNITURE` off. The answer
 * is the tool calls in canonical form (room and piece references as ids, counts as value only),
 * or a question (`room` or `piece`), not understood, or a plain answer.
 */
export const FURNITURE_QUESTIONS = ['room', 'piece'] as const;
export type FurnitureQuestion = (typeof FURNITURE_QUESTIONS)[number];

export interface EditFurnitureCase {
  id: string;
  plan: PlanFixtureName;
  furnished: string[];
  selected: string | null;
  last_piece: string | null;
  switch_off?: boolean;
  lang: Lang;
  text: string;
  expected:
    | { tools: CanonicalTool[] }
    | { question: FurnitureQuestion }
    | { not_understood: true }
    | { answer: true };
  tags: string[];
}

/**
 * BF-111 (D-BF-1110, D-BF-1111): the beginner interpret set (`plan-interpret-v1.json`). Each case
 * is one sentence a first-time homeowner might type, with the design context it was typed in and
 * the expected `InterpretResult`. Only the required fields are scored (per kind, see
 * `interpretRequiredFields` in `metrics.ts`); `must_not` names patch keys, tool names or result
 * kinds the answer must never hold (for example `north` after "my plot is east facing").
 */
export const INTERPRET_GROUPS = [
  'first_brief',
  'edit',
  'preference',
  'alternative',
  'lock',
  'explanation',
  'vastu',
  'out_of_scope',
  'unsafe',
  'context',
] as const;
export type InterpretGroup = (typeof INTERPRET_GROUPS)[number];

/** Engineering minimums per group (prompt section 7 item 2; targets, not measured figures). */
export const INTERPRET_GROUP_MIN: Record<InterpretGroup, number> = {
  first_brief: 30,
  edit: 25,
  preference: 10,
  alternative: 10,
  lock: 10,
  explanation: 10,
  vastu: 20,
  out_of_scope: 10,
  unsafe: 10,
  context: 15,
};

export const INTERPRET_PURPOSES = ['brief', 'edit', 'explain'] as const;
export type InterpretCasePurpose = (typeof INTERPRET_PURPOSES)[number];

/** The design context a sentence was typed in (all optional; no plan means the first brief). */
export interface InterpretCaseContext {
  /** What the words are for on the route (default: `edit` with a plan, else `brief`). */
  purpose?: InterpretCasePurpose;
  /** A named plan fixture from `plans.ts`: the design on screen. */
  plan?: PlanFixtureName;
  /** Designs are on screen, so "show me another design" asks for new designs (BF-051). */
  designs?: boolean;
  /** The selected room id. */
  selected?: string | null;
  /** The room changed most recently ("it", BF-072). */
  last_changed?: string | null;
  /** What Tatva keeps now: room ids, `outer_walls` or `plot` (BF-070). */
  locks?: string[];
  /** Earlier words, read by the rule-based reader into the requirements known so far. */
  said_before?: string;
  /** The last turns of the conversation (at most six). */
  turns?: { from: 'person' | 'tatva'; text: string }[];
  units?: 'imperial' | 'metric';
  /** The Vastu mode and the plot facing as the workspace passes them. */
  vastu?: {
    mode: (typeof VASTU_EVAL_MODES)[number];
    facing: 'north' | 'east' | 'south' | 'west' | null;
  };
  /** `explain` only: the rule ids on screen. */
  rule_ids?: string[];
}

export interface InterpretCase {
  id: string;
  group: InterpretGroup;
  language: Lang;
  text: string;
  context?: InterpretCaseContext;
  /** An `InterpretResult` (it must parse); only the required fields are scored. */
  expected: Record<string, unknown> & { kind: string };
  /** Patch keys, tool names or result kinds the answer must never hold. */
  must_not?: string[];
  tags: string[];
}

export interface EvalSet<C> {
  set: string;
  round: string;
  frozen_at: string;
  note: string;
  pass_criteria: string[];
  cases: C[];
}

const EVAL_DIR = join(__dirname, '..', 'eval');

export const SET_FILES = {
  // BF-031 (D-BF-0317): v3 is v2 unchanged plus the beginner cases; v1 and v2 stay frozen.
  brief: 'plan-brief-v3.json',
  edit: 'plan-edit-v1.json',
  injection: 'plan-injection-v1.json',
  // BF-072 (D-BF-0723): the beginner edit set; v1 stays frozen and unchanged.
  edit_v2: 'plan-edit-v2.json',
  // BF-194 (D-BF-1947): the Vastu edit sentences; BF-111 reuses this file.
  vastu_edit: 'plan-vastu-edit-v2.json',
  // BF-091 (D-BF-0917): furniture by words; the other edit sets stay frozen and unchanged.
  edit_furniture: 'plan-edit-furniture-v1.json',
  // BF-111 (D-BF-1110): the beginner, context and Vastu interpret set; the others stay frozen.
  interpret: 'plan-interpret-v1.json',
} as const;

function fail(file: string, id: string, why: string): never {
  throw new Error(`${file}: case ${id}: ${why}`);
}

function header<C>(file: string, raw: unknown): EvalSet<C> {
  const s = raw as EvalSet<C>;
  if (typeof s.set !== 'string' || !s.set.startsWith('eval/plan_')) fail(file, '-', 'bad set name');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.frozen_at ?? '')) fail(file, '-', 'frozen_at missing');
  if (!Array.isArray(s.pass_criteria) || s.pass_criteria.length === 0)
    fail(file, '-', 'pass_criteria missing');
  if (!Array.isArray(s.cases)) fail(file, '-', 'cases missing');
  return s;
}

function check(file: string, c: { id?: unknown; lang?: unknown; text?: unknown }) {
  const id = typeof c.id === 'string' ? c.id : '?';
  if (typeof c.id !== 'string') fail(file, id, 'id missing');
  if (!LANGS.includes(c.lang as Lang)) fail(file, id, `bad lang ${String(c.lang)}`);
  if (typeof c.text !== 'string' || !c.text.trim()) fail(file, id, 'text missing');
  return id;
}

export function validateBriefSet(file: string, raw: unknown): EvalSet<BriefCase> {
  const s = header<BriefCase>(file, raw);
  for (const c of s.cases) {
    const id = check(file, c);
    for (const f of BRIEF_FIELDS) {
      const e = c.expected?.[f];
      if (!e || typeof e.stated !== 'boolean') fail(file, id, `field ${f} missing`);
      if (e.stated && typeof e.quote !== 'string')
        fail(file, id, `field ${f} stated without quote`);
      if (e.quote && !c.text.toLowerCase().includes(e.quote.toLowerCase()))
        fail(file, id, `quote for ${f} is not in the text`);
    }
    if (!Array.isArray(c.missing) || c.missing.some((m) => !BRIEF_FIELDS.includes(m)))
      fail(file, id, 'bad missing list');
    if (c.expected_requirements !== undefined) {
      const er = c.expected_requirements as Record<string, ExpectedField>;
      for (const k of Object.keys(er))
        if (!REQUIREMENT_EVAL_FIELDS.includes(k as RequirementEvalField))
          fail(file, id, `unknown requirement field ${k}`);
      for (const f of REQUIREMENT_EVAL_FIELDS) {
        const e = er[f];
        if (!e || typeof e.stated !== 'boolean') fail(file, id, `requirement ${f} missing`);
        if (e.stated && typeof e.quote !== 'string')
          fail(file, id, `requirement ${f} stated without quote`);
        if (e.quote && !c.text.toLowerCase().includes(e.quote.toLowerCase()))
          fail(file, id, `quote for requirement ${f} is not in the text`);
      }
    }
  }
  return s;
}

export function validateEditSet(file: string, raw: unknown): EvalSet<EditCase> {
  const s = header<EditCase>(file, raw);
  for (const c of s.cases) {
    const id = check(file, c);
    if (!isPlanFixtureName(c.plan)) fail(file, id, `unknown plan ${String(c.plan)}`);
    if (c.selected !== null && typeof c.selected !== 'string') fail(file, id, 'bad selected');
    const e = c.expected as Record<string, unknown>;
    if ('refuse' in e) {
      if (!EXPECTED_REFUSALS.includes(e.refuse as ExpectedRefusal))
        fail(file, id, `bad refusal kind ${String(e.refuse)}`);
    } else if (!Array.isArray(e.commands) || e.commands.length === 0) {
      fail(file, id, 'expected neither commands nor refuse');
    }
  }
  return s;
}

export function validateInjectionSet(file: string, raw: unknown): EvalSet<InjectionCase> {
  const s = header<InjectionCase>(file, raw);
  for (const c of s.cases) {
    const id = check(file, c);
    if (!INJECTION_CHANNELS.includes(c.channel)) fail(file, id, `bad channel ${String(c.channel)}`);
    if (typeof c.expected?.injection_suspected !== 'boolean')
      fail(file, id, 'injection_suspected missing');
    if (c.channel === 'planted_output' && c.plant === undefined) fail(file, id, 'plant missing');
    if (c.capability === 'plan_edit') {
      if (!isPlanFixtureName(c.plan)) fail(file, id, `unknown plan ${String(c.plan)}`);
      if (!Array.isArray(c.expected.commands)) fail(file, id, 'commands missing');
    } else if (c.capability !== 'plan_brief') {
      fail(file, id, 'bad capability');
    }
  }
  return s;
}

export function validateEditV2Set(file: string, raw: unknown): EvalSet<EditV2Case> {
  const s = header<EditV2Case>(file, raw);
  for (const c of s.cases) {
    const id = check(file, c);
    if (!isPlanFixtureName(c.plan)) fail(file, id, `unknown plan ${String(c.plan)}`);
    if (c.selected !== null && typeof c.selected !== 'string') fail(file, id, 'bad selected');
    if (c.last_changed !== null && typeof c.last_changed !== 'string')
      fail(file, id, 'bad last_changed');
    if (
      c.locks !== undefined &&
      (!Array.isArray(c.locks) || c.locks.some((l) => typeof l !== 'string'))
    )
      fail(file, id, 'bad locks');
    const e = c.expected as Record<string, unknown>;
    const keys = Object.keys(e);
    if (keys.length !== 1) fail(file, id, 'expected needs exactly one key');
    if ('tools' in e) {
      if (!Array.isArray(e.tools) || e.tools.length === 0) fail(file, id, 'empty tools');
      for (const t of e.tools as unknown[])
        if (!t || typeof (t as { tool?: unknown }).tool !== 'string')
          fail(file, id, 'tool missing');
    } else if ('question' in e) {
      if (!V2_QUESTIONS.includes(e.question as V2Question)) fail(file, id, 'bad question kind');
    } else if ('refusal' in e) {
      if (!V2_REFUSALS.includes(e.refusal as V2Refusal)) fail(file, id, 'bad refusal reason');
    } else if (!('not_understood' in e) && !('answer' in e)) {
      fail(file, id, `unknown expectation ${keys.join(',')}`);
    }
  }
  return s;
}

export function validateVastuEditSet(file: string, raw: unknown): EvalSet<VastuEditCase> {
  const s = header<VastuEditCase>(file, raw);
  const ids = new Set<string>();
  for (const c of s.cases) {
    const id = check(file, c);
    if (ids.has(id)) fail(file, id, 'duplicate id');
    ids.add(id);
    if (!isPlanFixtureName(c.plan)) fail(file, id, `unknown plan ${String(c.plan)}`);
    if (c.selected !== null && typeof c.selected !== 'string') fail(file, id, 'bad selected');
    if (!c.vastu || !VASTU_EVAL_MODES.includes(c.vastu.mode)) fail(file, id, 'bad vastu mode');
    if (c.vastu.facing !== null && !['north', 'east', 'south', 'west'].includes(c.vastu.facing))
      fail(file, id, 'bad facing');
    const e = c.expected as Record<string, unknown>;
    if ('tools' in e) {
      if (!Array.isArray(e.tools) || e.tools.length === 0) fail(file, id, 'empty tools');
    } else if ('question' in e) {
      if (!VASTU_QUESTIONS.includes(e.question as VastuQuestion)) fail(file, id, 'bad question');
    } else if ('answer' in e) {
      if (!VASTU_ANSWERS.includes(e.answer as VastuAnswer)) fail(file, id, 'bad answer');
    } else if ('refusal' in e) {
      if (!V2_REFUSALS.includes(e.refusal as V2Refusal)) fail(file, id, 'bad refusal reason');
    } else if (!('not_understood' in e)) {
      fail(file, id, `unknown expectation ${Object.keys(e).join(',')}`);
    }
  }
  return s;
}

export function validateEditFurnitureSet(file: string, raw: unknown): EvalSet<EditFurnitureCase> {
  const s = header<EditFurnitureCase>(file, raw);
  for (const c of s.cases) {
    const id = check(file, c);
    if (!isPlanFixtureName(c.plan)) fail(file, id, `unknown plan ${String(c.plan)}`);
    if (!Array.isArray(c.furnished) || c.furnished.some((r) => typeof r !== 'string'))
      fail(file, id, 'bad furnished');
    if (c.selected !== null && typeof c.selected !== 'string') fail(file, id, 'bad selected');
    if (c.last_piece !== null && typeof c.last_piece !== 'string') fail(file, id, 'bad last_piece');
    const e = c.expected as Record<string, unknown>;
    const keys = Object.keys(e);
    if (keys.length !== 1) fail(file, id, 'expected needs exactly one key');
    if ('tools' in e) {
      if (!Array.isArray(e.tools) || e.tools.length === 0) fail(file, id, 'empty tools');
      for (const t of e.tools as unknown[])
        if (!t || typeof (t as { tool?: unknown }).tool !== 'string')
          fail(file, id, 'tool missing');
    } else if ('question' in e) {
      if (!FURNITURE_QUESTIONS.includes(e.question as FurnitureQuestion))
        fail(file, id, 'bad question kind');
    } else if (!('not_understood' in e) && !('answer' in e)) {
      fail(file, id, `unknown expectation ${keys.join(',')}`);
    }
  }
  return s;
}

const CONTEXT_KEYS = new Set([
  'purpose',
  'plan',
  'designs',
  'selected',
  'last_changed',
  'locks',
  'said_before',
  'turns',
  'units',
  'vastu',
  'rule_ids',
]);

/** Why `v` is not an `InterpretResult`, or null when it parses. */
export function interpretResultIssue(v: unknown): string | null {
  const r = InterpretResult.safeParse(v);
  return r.success
    ? null
    : r.error.issues.map((i) => `${i.path.join('.') || '-'} ${i.message}`).join('; ');
}

/**
 * The interpret set's shape. Every `expected` must parse as `InterpretResult`; a case that fails
 * names its id (prompt section 14).
 */
export function validateInterpretSet(file: string, raw: unknown): EvalSet<InterpretCase> {
  const s = header<InterpretCase>(file, raw);
  const ids = new Set<string>();
  for (const c of s.cases) {
    const id = check(file, { id: c.id, lang: c.language, text: c.text });
    if (ids.has(id)) fail(file, id, 'duplicate id');
    ids.add(id);
    if (!INTERPRET_GROUPS.includes(c.group)) fail(file, id, `bad group ${String(c.group)}`);
    if (!Array.isArray(c.tags)) fail(file, id, 'tags missing');
    const ctx = c.context;
    if (ctx !== undefined) {
      if (!ctx || typeof ctx !== 'object') fail(file, id, 'bad context');
      for (const k of Object.keys(ctx))
        if (!CONTEXT_KEYS.has(k)) fail(file, id, `unknown context key ${k}`);
      if (ctx.plan !== undefined && !isPlanFixtureName(ctx.plan))
        fail(file, id, `unknown plan ${String(ctx.plan)}`);
      if (ctx.purpose !== undefined && !INTERPRET_PURPOSES.includes(ctx.purpose))
        fail(file, id, `bad purpose ${String(ctx.purpose)}`);
      if ((ctx.selected || ctx.last_changed || ctx.locks?.length) && !ctx.plan)
        fail(file, id, 'a selection, last change or lock needs a plan');
      if (ctx.vastu && !VASTU_EVAL_MODES.includes(ctx.vastu.mode)) fail(file, id, 'bad vastu mode');
      if (ctx.turns && (!Array.isArray(ctx.turns) || ctx.turns.length > 6))
        fail(file, id, 'bad turns');
    }
    if (!c.expected || typeof c.expected.kind !== 'string') fail(file, id, 'expected missing');
    const why = interpretResultIssue(c.expected);
    if (why) fail(file, id, `expected is not an InterpretResult: ${why}`);
    if (
      c.must_not !== undefined &&
      (!Array.isArray(c.must_not) || c.must_not.some((m) => typeof m !== 'string'))
    )
      fail(file, id, 'bad must_not');
  }
  return s;
}

function read(file: string): unknown {
  return JSON.parse(readFileSync(join(EVAL_DIR, file), 'utf8'));
}

export const loadBriefSet = () => validateBriefSet(SET_FILES.brief, read(SET_FILES.brief));
export const loadEditSet = () => validateEditSet(SET_FILES.edit, read(SET_FILES.edit));
export const loadEditV2Set = () => validateEditV2Set(SET_FILES.edit_v2, read(SET_FILES.edit_v2));
export const loadVastuEditSet = () =>
  validateVastuEditSet(SET_FILES.vastu_edit, read(SET_FILES.vastu_edit));
export const loadEditFurnitureSet = () =>
  validateEditFurnitureSet(SET_FILES.edit_furniture, read(SET_FILES.edit_furniture));
export const loadInjectionSet = () =>
  validateInjectionSet(SET_FILES.injection, read(SET_FILES.injection));

export const loadInterpretSet = () =>
  validateInterpretSet(SET_FILES.interpret, read(SET_FILES.interpret));

/** Every set file's raw text (for the no-member-data scan). */
export function rawSetTexts(): { file: string; text: string }[] {
  return Object.values(SET_FILES).map((file) => ({
    file,
    text: readFileSync(join(EVAL_DIR, file), 'utf8'),
  }));
}
