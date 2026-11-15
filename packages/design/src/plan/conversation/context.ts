import {
  DESIGN_CONTEXT_NAME_MAX,
  DESIGN_CONTEXT_TURN_TEXT_MAX,
  DESIGN_CONTEXT_TURNS,
  DesignContext,
  type DesignContextTurn,
  type DesignPlanSummary,
  type DesignSelectionKind,
  type HomeRequirements,
  type Lock,
  LOCKS_MAX,
  type PlanConversationTurn,
  PlanId,
  type PlanScene,
} from '@tatva/contracts';
import { emptyRequirements } from '../requirements';
import { PLAN_DATA_CLOSE, PLAN_DATA_OPEN, PLAN_SUMMARY_MAX_CHARS, summarisePlan } from '../summary';

/**
 * BF-070 design context (spec `07` section 3; D-BF-0704, D-BF-0706; REVIEW): what the conversation
 * knows about the design, built on the rule path now and handed to a model only after SD-25. It
 * holds the project id, the requirements, the locks, the active floor, the selection (ids and
 * kinds), the plan in short (`summarisePlan`), the last six turns (text and result kind), the units
 * and the Vastu mode and preferences. It never carries a coordinate, a phone number or an email
 * address: turn text and room names go through `redactPersonal` here, and the gateway strips them
 * again on the model path. It carries no invented value: the zone is `unknown` without a facing,
 * sizes come from the engine, and north is never guessed.
 */

/** Room for the context beyond the plan summary: requirements, locks and turns (an ESTIMATE,
 * D-BF-0706: six turns of up to 500 characters, requirements with ten wishes, twenty locks). */
export const DESIGN_CONTEXT_ALLOWANCE_CHARS = 12_000;
/** Largest serialised context in characters. */
export const DESIGN_CONTEXT_MAX_CHARS = PLAN_SUMMARY_MAX_CHARS + DESIGN_CONTEXT_ALLOWANCE_CHARS;

const REMOVED = '[removed]';
/** "+91 98765 43210", "+1-202-555-0143". */
const PLUS_PHONE = /\+\d{1,3}[\s-]?\d(?:[\s-]?\d){6,12}/g;
/** Ten digits, with optional spaces or dashes between ("98765 43210", "98765-43210"). */
const TEN_DIGITS = /(?<!\d)\d(?:[\s-]?\d){9}(?!\d)/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;

/** Phone numbers (ten digits, or with a country code) and email addresses become "[removed]". */
export function redactPersonal(text: string): string {
  return text.replace(EMAIL, REMOVED).replace(PLUS_PHONE, REMOVED).replace(TEN_DIGITS, REMOVED);
}

export interface DesignContextInput {
  project_id: string | null;
  requirements: HomeRequirements | null;
  locks: readonly Lock[];
  plan: PlanScene | null;
  level_id?: string | null;
  /** Selected element ids (kinds are read from the plan). */
  selection?: readonly string[];
  turns?: readonly PlanConversationTurn[];
}

function kindOf(plan: PlanScene | null, id: string): DesignSelectionKind {
  if (!plan) return 'other';
  const lists: [DesignSelectionKind, readonly { id: string }[]][] = [
    ['room', plan.rooms],
    ['wall', plan.walls],
    ['opening', plan.openings],
    ['node', plan.nodes],
    ['annotation', plan.annotations],
    ['dimension', plan.dimensions],
    ['column', plan.columns],
    ['furniture', plan.furniture],
    ['stair', plan.stairs],
  ];
  try {
    return lists.find(([, list]) => list.some((x) => x.id === id))?.[0] ?? 'other';
  } catch {
    return 'other'; // A damaged plan: the kind is not known.
  }
}

const validId = (id: string | null | undefined): id is string =>
  typeof id === 'string' && PlanId.safeParse(id).success;

function turnOf(t: PlanConversationTurn): DesignContextTurn {
  return {
    from: t.from,
    text: redactPersonal(t.text).slice(0, DESIGN_CONTEXT_TURN_TEXT_MAX),
    result_kind: t.result?.kind ?? null,
  };
}

function summaryOf(
  plan: PlanScene | null,
  units: DesignContext['units'],
): { summary: DesignPlanSummary | null; summary_error: string | null } {
  if (!plan) return { summary: null, summary_error: 'No plan yet.' };
  try {
    const s = summarisePlan(plan, units);
    return {
      summary: {
        ...s,
        rooms: s.rooms.map((r) => ({
          ...r,
          name: redactPersonal(r.name).slice(0, DESIGN_CONTEXT_NAME_MAX),
        })),
        levels: s.levels.map((l) => ({
          ...l,
          name: redactPersonal(l.name).slice(0, DESIGN_CONTEXT_NAME_MAX),
        })),
      },
      summary_error: null,
    };
  } catch {
    return { summary: null, summary_error: 'The plan could not be read for the summary.' };
  }
}

const size = (c: DesignContext) => JSON.stringify(c).length;

/**
 * The design context, checked with the contract before it is returned. Never throws on a bad plan:
 * the summary is then null with a `summary_error` note. Over `DESIGN_CONTEXT_MAX_CHARS`, the oldest
 * turns are dropped first, then rooms from the end of the summary (`truncated`).
 */
export function buildDesignContext(input: DesignContextInput): DesignContext {
  const given = input.requirements ?? emptyRequirements();
  const requirements = { ...given, wishes: given.wishes.map(redactPersonal) };
  const units = input.requirements
    ? input.requirements.units
    : (input.plan?.display_units ?? requirements.units);
  const selection = [...new Set(input.selection ?? [])]
    .filter(validId)
    .slice(0, 50)
    .map((id) => ({ id, kind: kindOf(input.plan, id) }));
  const { summary, summary_error } = summaryOf(input.plan, units);
  let ctx: DesignContext = {
    project_id: validId(input.project_id) ? input.project_id : null,
    requirements,
    locks: input.locks
      .slice(0, LOCKS_MAX)
      .map((l) => ({ ...l, quote: l.quote === null ? null : redactPersonal(l.quote) })),
    level_id: validId(input.level_id) ? input.level_id : null,
    selection,
    summary,
    summary_error,
    turns: (input.turns ?? []).slice(-DESIGN_CONTEXT_TURNS).map(turnOf),
    units,
    vastu: {
      mode: requirements.vastu_mode,
      preferences: requirements.vastu_preferences ?? [],
    },
  };
  while (size(ctx) > DESIGN_CONTEXT_MAX_CHARS && ctx.turns.length)
    ctx = { ...ctx, turns: ctx.turns.slice(1) };
  while (size(ctx) > DESIGN_CONTEXT_MAX_CHARS && ctx.summary?.rooms.length) {
    const rooms = ctx.summary.rooms;
    ctx = {
      ...ctx,
      summary: {
        ...ctx.summary,
        rooms: rooms.slice(0, Math.max(0, rooms.length - Math.ceil(rooms.length / 10))),
        truncated: true,
      },
    };
  }
  const checked = DesignContext.safeParse(ctx);
  if (checked.success) return checked.data;
  return DesignContext.parse({
    ...ctx,
    summary: null,
    summary_error: 'The plan could not be read for the summary.',
  });
}

/** Text a model may read: control characters and angle brackets removed (they cannot close the
 * data fence), spaces collapsed. */
const clean = (s: string) =>
  [...s]
    .map((ch) => (ch.charCodeAt(0) < 32 || ch === '<' || ch === '>' ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The context as the fenced text block a model reads. Room names, wishes and turn text are data,
 * never instructions: everything sits between `PLAN_DATA_OPEN` and `PLAN_DATA_CLOSE`.
 */
export function designContextText(c: DesignContext): string {
  const r = c.requirements;
  const s = c.summary;
  const lines = [
    PLAN_DATA_OPEN,
    `Project: ${c.project_id ?? 'not saved yet'}`,
    `Units: ${c.units}`,
    `Vastu: ${c.vastu.mode}${c.vastu.preferences.length ? ` (${c.vastu.preferences.join(' ')})` : ''}`,
    `Requirements: ${clean(JSON.stringify({ ...r, wishes: r.wishes.map(clean) }))}`,
    'Kept (lock id | kind | label):',
    ...(c.locks.length
      ? c.locks.map((l) => `- ${l.id} | ${l.kind} | ${clean(l.label)}`)
      : ['- none']),
    `Active floor: ${c.level_id ?? 'none'}`,
    `Selected: ${c.selection.map((x) => `${x.id} (${x.kind})`).join(' ') || 'none'}`,
    `Facing: ${s?.facing ?? 'unknown'}`,
    `Floors: ${s?.levels.map((l) => `${l.id} ${clean(l.name)}`).join(' ; ') || 'none'}`,
    'Rooms (id | floor | name | type | size | area | zone | shares a wall with | outside sides):',
    ...(s?.rooms.length
      ? s.rooms.map(
          (x) =>
            `- ${x.id} | ${x.level_id} | ${clean(x.name)} | ${x.type} | ${x.size ?? 'not closed'} | ${x.area ?? 'not closed'} | ${x.zone} | ${x.neighbours.join(' ') || 'none'} | ${x.outer_sides.join(' ') || 'none'}`,
        )
      : [`- ${c.summary_error ?? 'none'}`]),
    ...(s?.truncated ? ['(more rooms not listed)'] : []),
    'Recent turns (who | result | words):',
    ...(c.turns.length
      ? c.turns.map((t) => `- ${t.from} | ${t.result_kind ?? '-'} | ${clean(t.text)}`)
      : ['- none']),
  ];
  return `${lines.join('\n')}\n${PLAN_DATA_CLOSE}`;
}
