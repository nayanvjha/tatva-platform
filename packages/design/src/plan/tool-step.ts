import { type Lock, LOCKS_MAX, type PlanScene, type PlanToolCall } from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import { isQuoteOf } from './brief-draft';
import type { PlanCommand } from './commands';
import {
  describeLock,
  lockFromRef,
  type LockChange,
  nextLockId,
  removeLockQuestion,
  wholeLock,
} from './locks';
import type { RefOption } from './refs';
import { planToolCommands, type PlanToolNumber, type PlanToolRefusal } from './tools';

/**
 * BF-070 (D-BF-0702; REVIEW): one tool call to a design step, `{ commands, lock_changes }`. The
 * plan tools go through `planToolCommands` unchanged (no lock changes); `add_lock` and
 * `remove_lock` give lock changes and never a plan command. A room reference that fits more than
 * one room is refused as `ambiguous` with the question to ask (spec `08` rule 2), never a guess.
 * `remove_lock` is always a proposal whose summary is the question "Stop keeping the Pooja room?":
 * it needs Apply, like every change. The locks are then checked by `runDesign`.
 */

export interface PlanToolStepOptions {
  an?: PlanAnalysis;
  /** The locks active now. */
  locks?: readonly Lock[];
  selection?: readonly string[];
  level_id?: string | null;
  /** The new lock's id (default: the next free `lock-n`). */
  lock_id?: string;
  /** The new lock's time, ISO UTC (default: now). */
  now?: string;
}

export type PlanToolStepResult =
  | {
      ok: true;
      commands: PlanCommand[];
      lock_changes: LockChange[];
      numbers: PlanToolNumber[];
      rooms: string[];
      summary: string;
    }
  | {
      ok: false;
      reason_kind: PlanToolRefusal;
      detail: string;
      /** For `ambiguous`: the question and the rooms to pick from. */
      question?: { text: string; options: RefOption[] };
    };

export function planToolStep(
  call: PlanToolCall,
  plan: PlanScene,
  said: string,
  opts: PlanToolStepOptions = {},
): PlanToolStepResult {
  const locks = opts.locks ?? [];
  if (call.name === 'remove_lock') {
    const lock = locks.find((l) => l.id === call.args.lock_id);
    if (!lock)
      return { ok: false, reason_kind: 'unsupported', detail: 'Tatva is not keeping that.' };
    return {
      ok: true,
      commands: [],
      lock_changes: [{ op: 'remove', lock_id: lock.id }],
      numbers: [],
      rooms: lock.room_id && plan.rooms.some((r) => r.id === lock.room_id) ? [lock.room_id] : [],
      summary: removeLockQuestion(lock, plan),
    };
  }
  if (call.name !== 'add_lock') {
    const r = planToolCommands(call, plan, said, opts.an ?? analysePlan(plan));
    return r.ok ? { ...r, lock_changes: [] } : r;
  }

  const { what, size_only, quote } = call.args;
  if (!isQuoteOf(said, quote))
    return {
      ok: false,
      reason_kind: 'ungrounded',
      detail: 'the words to keep are not in the request',
    };
  const base = {
    id: opts.lock_id ?? nextLockId(locks),
    created_at: opts.now ?? new Date().toISOString(),
  };
  let lock: Lock;
  if (what === 'outer_walls' || what === 'plot') {
    lock = wholeLock(what, quote, base);
  } else {
    const made = lockFromRef(plan, what, quote, {
      ...base,
      size_only: size_only ?? false,
      selection: opts.selection ?? [],
      level_id: opts.level_id ?? null,
    });
    if (!made.ok)
      return made.kind === 'question'
        ? {
            ok: false,
            reason_kind: 'ambiguous',
            detail: made.question,
            question: { text: made.question, options: made.options },
          }
        : { ok: false, reason_kind: 'unknown_room', detail: made.message };
    lock = made.lock;
  }
  const same = locks.find(
    (l) => l.kind === lock.kind && (l.room_id ?? null) === (lock.room_id ?? null),
  );
  if (same)
    return {
      ok: true,
      commands: [],
      lock_changes: [],
      numbers: [],
      rooms: lock.room_id ? [lock.room_id] : [],
      summary: `Tatva is already keeping that (${describeLock(same, plan)}).`,
    };
  if (locks.length >= LOCKS_MAX)
    return {
      ok: false,
      reason_kind: 'unsupported',
      detail: `You can keep up to ${LOCKS_MAX} things at once. Stop keeping one first.`,
    };
  return {
    ok: true,
    commands: [],
    lock_changes: [{ op: 'add', lock }],
    numbers: [],
    rooms: lock.room_id ? [lock.room_id] : [],
    summary: `${describeLock(lock, plan)}.`,
  };
}
