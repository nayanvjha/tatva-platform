import type {
  PartDiffRow,
  PartModelStep,
  PartSpec,
  PartSpecParams,
  PlanScene,
  PlanToolCall,
} from '@tatva/contracts';
import { PlanCommandError } from '../errors';
import { FurnitureCommandError } from '../furniture/commands';
import { quoteStatesLength, statedLengthMm } from '../tools';
import { applyPartCommand, type PartCommand } from './commands';
import { PartSpecError } from './errors';

/**
 * AHS-P02.7: what code makes of one Tatva AI `part_model` step. A model names a family and
 * values said by the person; code checks every quote, builds the parts on a copy of the plan, and
 * writes the diff and the summary. Nothing here is applied to the person's plan: a proposal is
 * applied only after a person approves (AHS-P02.6).
 */
export type PartProposalOutcome =
  | {
      kind: 'proposal';
      object_id: string;
      command: PartCommand;
      spec: PartSpec;
      diff: PartDiffRow[];
      /** Params the model named without the person's words for them (never applied). */
      missing: string[];
      /** Written by code from the computed spec, never the model's prose. */
      summary: string;
    }
  | {
      kind: 'question';
      reason: PartQuestionReason;
      /** Written by code (or the model's question, which holds no number). */
      question: string;
      rule: string | null;
    }
  | { kind: 'route'; text: string };

export type PartQuestionReason =
  | 'ask_user'
  | 'unknown_object'
  | 'missing'
  | 'validation_failed'
  | 'has_spec'
  | 'no_spec'
  | 'locked'
  | 'nothing';

/** nl-trial 8: placing a piece is a plan command (move_furniture), not a part edit. */
export const PART_ROUTE_PLACEMENT =
  'Placing or moving a piece in the room is a plan change. Ask the plan assistant to move it.';

const ask = (
  reason: PartQuestionReason,
  question: string,
  rule: string | null = null,
): PartProposalOutcome => ({ kind: 'question', reason, question: question.slice(0, 200), rule });

const LOWER_KEYS = new Set(['name', 'family', 'param', 'unit', 'route']);

/**
 * Enum values lower-cased before the step is parsed (doc 18): `Table` and `MM` are read as
 * `table` and `mm`. Only enum-valued keys change; quotes and text keep the person's case.
 */
export function normalisePartModelStep(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(normalisePartModelStep);
  if (!raw || typeof raw !== 'object') return raw;
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([k, v]) => [
      k,
      LOWER_KEYS.has(k) && typeof v === 'string'
        ? v.trim().toLowerCase()
        : normalisePartModelStep(v),
    ]),
  );
}

/** The part-by-part difference between the piece's current spec and the proposed one. */
export function partDiff(before: PartSpec | undefined, after: PartSpec): PartDiffRow[] {
  const was = new Map((before?.parts ?? []).map((p) => [p.id, p]));
  const rows: PartDiffRow[] = [];
  for (const p of after.parts) {
    const old = was.get(p.id);
    if (!old) {
      rows.push({ part_id: p.id, change: 'added', fields: [] });
      continue;
    }
    was.delete(p.id);
    const fields: string[] = [];
    if (JSON.stringify(old.frame) !== JSON.stringify(p.frame)) fields.push('frame');
    if (JSON.stringify(old.ops) !== JSON.stringify(p.ops)) fields.push('ops');
    if (old.finish_id !== p.finish_id) fields.push('finish_id');
    if ((old.parent ?? null) !== (p.parent ?? null)) fields.push('parent');
    if (old.board_mm !== p.board_mm) fields.push('board_mm');
    if (old.grain !== p.grain) fields.push('grain');
    if (fields.length) rows.push({ part_id: p.id, change: 'changed', fields });
  }
  for (const id of was.keys()) rows.push({ part_id: id, change: 'removed', fields: [] });
  return rows;
}

const words = (k: string) => k.replace(/_/g, ' ');

function summarise(label: string, params: PartSpecParams, diff: PartDiffRow[]): string {
  const set = Object.entries(params).map(([k, v]) => `${words(k)} ${v} mm`);
  const added = diff.filter((d) => d.change === 'added').map((d) => d.part_id);
  const removed = diff.filter((d) => d.change === 'removed').map((d) => d.part_id);
  const bits = [
    set.length ? `sets ${set.join(', ')}` : '',
    added.length && added.length < 8 ? `adds ${added.join(', ')}` : '',
    removed.length ? `removes ${removed.join(', ')}` : '',
  ].filter(Boolean);
  return `${label}: ${bits.join('; ')}.`.slice(0, 300);
}

/** One `propose_part_spec` or `propose_part_edit` call, built and checked on a copy. */
export function partProposalFromCall(
  call: PlanToolCall,
  plan: PlanScene,
  said: string,
): PartProposalOutcome {
  if (call.name !== 'propose_part_spec' && call.name !== 'propose_part_edit')
    return ask('nothing', 'Tatva AI can only suggest furniture part changes here.');
  const piece = plan.furniture.find((f) => f.id === call.args.object_id);
  if (!piece) return ask('unknown_object', 'Which piece of furniture do you mean?');
  if (piece.locked) return ask('locked', 'That piece is locked. Unlock it to change its parts.');

  const params: PartSpecParams = {};
  const missing: string[] = [];
  for (const c of call.args.changes) {
    if (quoteStatesLength(said, c.value)) params[c.param] = statedLengthMm(c.value);
    else if (!missing.includes(c.param)) missing.push(c.param);
  }
  if (!Object.keys(params).length)
    return ask('missing', `What ${words(missing[0] ?? 'size')} would you like, in mm or cm?`);

  let command: PartCommand;
  if (call.name === 'propose_part_spec') {
    if (piece.part_spec)
      return ask('has_spec', 'This piece already has parts. What would you like to change?');
    command = {
      type: 'set_part_spec',
      furniture_id: piece.id,
      family: call.args.family,
      params,
    };
  } else {
    if (!piece.part_spec)
      return ask('no_spec', 'This piece has no parts yet. What kind of piece should it be?');
    command = {
      type: 'edit_part_params',
      furniture_id: piece.id,
      params,
      ...(call.args.preserve.length ? { preserve: call.args.preserve } : {}),
    };
  }
  let after: PlanScene;
  try {
    after = applyPartCommand(plan, command);
  } catch (err) {
    // An out-of-range or impossible value is asked about, never clamped (VALIDATION_FAILED).
    if (err instanceof PartSpecError)
      return ask(
        'validation_failed',
        `That would not work: ${err.message} What would you like instead?`,
        err.rule,
      );
    if (err instanceof FurnitureCommandError || err instanceof PlanCommandError)
      return ask('validation_failed', err.message);
    throw err;
  }
  const spec = after.furniture.find((f) => f.id === piece.id)!.part_spec!;
  const diff = partDiff(piece.part_spec, spec);
  return {
    kind: 'proposal',
    object_id: piece.id,
    command,
    spec,
    diff,
    missing,
    summary: summarise(piece.item.label, params, diff),
  };
}

/** A whole step: a placement route, the model's own question, nothing, or one proposal. */
export function partProposalFromStep(
  step: PartModelStep,
  plan: PlanScene,
  said: string,
): PartProposalOutcome {
  if (step.route === 'placement') return { kind: 'route', text: PART_ROUTE_PLACEMENT };
  const call = step.tool_calls[0];
  if (!call)
    return ask(
      step.ask ? 'ask_user' : 'nothing',
      step.ask ?? 'What would you like to change about this piece?',
    );
  return partProposalFromCall(call, plan, said);
}
