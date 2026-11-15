import {
  type HomeRequirements,
  PLAN_CONVERSATION_TEXT_MAX,
  type PlanConversationTurn,
  PlanScene,
  type RequirementPatch,
} from '@tatva/contracts';
import {
  applyRequirementPatch,
  type CannotFit,
  type GenerateHomeResult,
  type HomeOption,
  type RelaxSuggestion,
} from '@tatva/design';
import { OPTIONS_COPY as C, fill } from './copy';

/**
 * BF-050 (D-BF-0503, REVIEW): the options kept with the conversation draft (`draft-store.ts`),
 * never in `store.ts` (plan storage). An option is stored without the engine's own `variant`
 * (the cards never read it). `requirementsHash` is the requirements the options were made from:
 * when the requirements change, the options are cleared and the person is asked to make new ones.
 * After "Choose", the options move with the conversation to the plan's key, so the person can come
 * back to them until they make a change (the way back is BF-060's simple workspace).
 */
export type StoredOption = Omit<HomeOption, 'variant'>;

export interface OptionsState {
  list: StoredOption[] | null;
  cannotFit: CannotFit | null;
  chosenKey: string | null;
  requirementsHash: string;
  /** `generateHome`'s notes when fewer than three came back (plain words, kept as text). */
  problems?: string[];
}

const CAUSES = new Set([
  'too_small',
  'too_narrow',
  'rule_cap',
  'shape_unsupported',
  'stair_no_space',
  'too_long',
  'engine_error',
]);

/** A stable short hash of the requirements' values (sources left out: who said it is not a change). */
export function requirementsHash(req: HomeRequirements | null): string {
  if (!req) return 'none';
  const { sources: _sources, ...values } = req;
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
          )
        : v;
  const s = JSON.stringify(sorted(values));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function toStored(o: HomeOption): StoredOption {
  const { variant: _variant, ...rest } = o;
  return rest;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function parseOption(raw: unknown): StoredOption | null {
  if (!isObj(raw)) return null;
  if (typeof raw.key !== 'string' || typeof raw.title !== 'string') return null;
  if (!Array.isArray(raw.soft_findings) || !isObj(raw.stamp)) return null;
  const scene = PlanScene.safeParse(raw.scene);
  if (!scene.success) return null;
  return { ...(raw as unknown as StoredOption), scene: scene.data };
}

function parseCannotFit(raw: unknown): CannotFit | null {
  if (!isObj(raw) || typeof raw.cause !== 'string' || !CAUSES.has(raw.cause)) return null;
  if (!isObj(raw.numbers) || !Array.isArray(raw.relax_suggestions)) return null;
  if (Object.values(raw.numbers).some((n) => typeof n !== 'number')) return null;
  return raw as unknown as CannotFit;
}

/** The stored options parsed (every scene with the contract), or null when damaged. */
export function parseOptionsState(raw: unknown): OptionsState | null {
  if (!isObj(raw) || typeof raw.requirementsHash !== 'string') return null;
  const list =
    raw.list === null
      ? null
      : Array.isArray(raw.list) && raw.list.length <= 3
        ? raw.list.map(parseOption)
        : undefined;
  if (list === undefined || (list && list.some((o) => o === null))) return null;
  const cannotFit = raw.cannotFit === null ? null : parseCannotFit(raw.cannotFit);
  if (raw.cannotFit !== null && cannotFit === null) return null;
  if (raw.chosenKey !== null && typeof raw.chosenKey !== 'string') return null;
  const problems = Array.isArray(raw.problems)
    ? raw.problems.filter((p): p is string => typeof p === 'string').slice(0, 10)
    : undefined;
  return {
    list: list as StoredOption[] | null,
    cannotFit,
    chosenKey: raw.chosenKey ?? null,
    requirementsHash: raw.requirementsHash,
    ...(problems ? { problems } : {}),
  };
}

/** The options state from `generateHome`'s answer (a `needs` answer has none). */
export function optionsFromHome(home: GenerateHomeResult, hash: string): OptionsState | null {
  if (home.ok)
    return {
      // Named by place on screen (Design A, B, C), so the first card is always "Design A"; the
      // engine's own layout key stays in `scene.origin.variant`.
      list: home.options.slice(0, 3).map((o, i) => ({ ...toStored(o), key: 'ABC'[i]! })),
      cannotFit: null,
      chosenKey: null,
      requirementsHash: hash,
      problems: home.problems,
    };
  if ('cannot_fit' in home)
    return { list: null, cannotFit: home.cannot_fit, chosenKey: null, requirementsHash: hash };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Relax suggestions as requirement changes

const PATCH_FIELDS = ['bedrooms', 'bathrooms', 'attached_baths', 'extras', 'parking_cars'] as const;

/**
 * The requirement change a relax suggestion makes (BF-030's `RequirementPatch`), or null when it
 * changes the plot (a larger plot, lower open space at the edges, more floors on a plot): those
 * are not offered as buttons here (the person changes the plot on the card).
 */
export function relaxPatch(s: RelaxSuggestion): RequirementPatch | null {
  const keys = PATCH_FIELDS.filter((k) => s.brief_patch[k] !== undefined);
  if (!keys.length || s.floors_above_ground !== undefined) return null;
  const quote = s.label.slice(0, 200);
  const patch: Record<string, unknown> = {
    quotes: keys.map((k) => ({ field: k, quote })),
  };
  for (const k of keys) patch[k] = s.brief_patch[k];
  return patch as RequirementPatch;
}

/** The requirements with the suggestion applied, or null when it cannot be applied. */
export function applyRelax(req: HomeRequirements, s: RelaxSuggestion): HomeRequirements | null {
  const patch = relaxPatch(s);
  if (!patch) return null;
  const r = applyRequirementPatch(req, patch, 'answered');
  return r.dropped.length ? null : r.requirements;
}

/** "3 bedrooms instead of 4", or the suggestion's own words without the full stop. */
export function relaxChange(s: RelaxSuggestion, req: HomeRequirements): string {
  const b = s.brief_patch.bedrooms;
  if (s.kind === 'fewer_bedrooms' && b !== undefined && req.bedrooms !== null)
    return `${b} bedroom${b === 1 ? '' : 's'} instead of ${req.bedrooms}`;
  return s.label.replace(/\.$/, '');
}

// ---------------------------------------------------------------------------------------------
// Turns

const id = () => {
  const r =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `opt-${Date.now().toString(36)}-${r}`;
};

export const personTurn = (text: string): PlanConversationTurn => ({
  id: id(),
  at: new Date().toISOString(),
  from: 'person',
  text: text.slice(0, PLAN_CONVERSATION_TEXT_MAX),
});

/** A Tatva message on the rule path (it carries the honesty label like every Tatva reply). */
export const tatvaTurn = (text: string): PlanConversationTurn => {
  const t = text.slice(0, PLAN_CONVERSATION_TEXT_MAX);
  return {
    id: id(),
    at: new Date().toISOString(),
    from: 'tatva',
    text: t,
    result: { kind: 'answer', reader: 'rule', text: t, sources: [] },
  };
};

/** "30 by 40 ft" or "9.1 by 12.2 m". */
export function plotWords(req: HomeRequirements): string | null {
  if (!req.plot) return null;
  const { width_mm: w, depth_mm: d } = req.plot;
  if (req.units === 'metric') return `${(w / 1000).toFixed(1)} by ${(d / 1000).toFixed(1)} m`;
  const f = (mm: number) => String(Math.round(mm / 304.8));
  return `${f(w)} by ${f(d)} ft`;
}

/** "Here are 3 designs for your 3BHK on a 30 by 40 ft plot." */
export function optionsTurnText(n: number, req: HomeRequirements): string {
  const plot = plotWords(req);
  if (!plot || req.bedrooms === null) return fill(C['options.title'], { n: String(n) });
  return fill(n === 1 ? C['options.bot_one'] : C['options.bot'], {
    n: String(n),
    bhk: `${req.bedrooms}BHK`,
    plot,
  });
}

/** "3 bedrooms" for "Fitting 3 bedrooms on your plot"; "your rooms" without a count. */
export function roomsWords(req: HomeRequirements | null): string {
  const b = req?.bedrooms;
  return b ? `${b} bedroom${b === 1 ? '' : 's'}` : 'your rooms';
}
