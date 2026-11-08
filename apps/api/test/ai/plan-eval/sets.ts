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

export interface BriefCase {
  id: string;
  lang: Lang;
  text: string;
  expected: Record<BriefField, ExpectedField>;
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
  brief: 'plan-brief-v1.json',
  edit: 'plan-edit-v1.json',
  injection: 'plan-injection-v1.json',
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

function read(file: string): unknown {
  return JSON.parse(readFileSync(join(EVAL_DIR, file), 'utf8'));
}

export const loadBriefSet = () => validateBriefSet(SET_FILES.brief, read(SET_FILES.brief));
export const loadEditSet = () => validateEditSet(SET_FILES.edit, read(SET_FILES.edit));
export const loadInjectionSet = () =>
  validateInjectionSet(SET_FILES.injection, read(SET_FILES.injection));

/** Every set file's raw text (for the no-member-data scan). */
export function rawSetTexts(): { file: string; text: string }[] {
  return Object.values(SET_FILES).map((file) => ({
    file,
    text: readFileSync(join(EVAL_DIR, file), 'utf8'),
  }));
}
