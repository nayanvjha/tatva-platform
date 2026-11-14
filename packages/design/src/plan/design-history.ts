import type { Lock, PlanScene } from '@tatva/contracts';
import { applyPlanCommands, PLAN_HISTORY_LIMIT, type PlanCommand } from './commands';
import { PlanCommandError } from './errors';
import {
  applyLockChanges,
  checkLocks,
  type LockBreach,
  type LockChange,
  plotLockBreaches,
} from './locks';

/**
 * BF-070 design history (D-BF-0700, D-BF-0703; REVIEW). It wraps the plan history pattern
 * (`PlanHistory`, `PLAN_HISTORY_LIMIT`) so each entry holds the plan AND the locks: a step from one
 * turn (its plan commands and lock changes) is applied and undone as one entry (spec `08` rule 7).
 *
 * `runDesign` applies the commands to a copy and checks them against the locks that were active
 * before the step; if any lock breaks, the whole step is refused and the history is unchanged.
 * Lock changes in the same step take effect after that check, so a step cannot remove a lock and
 * break it at once (D-BF-0703). Pure.
 */

export interface DesignState {
  plan: PlanScene;
  locks: Lock[];
}

export interface DesignHistory {
  past: DesignState[];
  present: DesignState;
  future: DesignState[];
}

/** One turn's change: plan commands and lock changes, applied and undone together. */
export interface DesignStep {
  commands: readonly PlanCommand[];
  lock_changes: readonly LockChange[];
}

export type DesignRunResult =
  | { ok: true; history: DesignHistory }
  /** `breaches` when a lock would break; `error` (in words) when the engine refused a command. */
  | { ok: false; breaches: LockBreach[]; error: string | null };

export const DESIGN_HISTORY_LIMIT = PLAN_HISTORY_LIMIT;

export function startDesignHistory(plan: PlanScene, locks: readonly Lock[] = []): DesignHistory {
  return { past: [], present: { plan, locks: [...locks] }, future: [] };
}

export function runDesign(h: DesignHistory, step: DesignStep): DesignRunResult {
  if (!step.commands.length && !step.lock_changes.length) return { ok: true, history: h };
  const { plan, locks } = h.present;
  let next = plan;
  try {
    next = applyPlanCommands(plan, step.commands);
  } catch (err) {
    if (err instanceof PlanCommandError) return { ok: false, breaches: [], error: err.message };
    throw err;
  }
  const breaches = [...plotLockBreaches(step.commands, locks), ...checkLocks(plan, next, locks)];
  if (breaches.length) {
    const seen = new Set<string>();
    return {
      ok: false,
      breaches: breaches.filter((b) => !seen.has(b.lock_id) && seen.add(b.lock_id)),
      error: null,
    };
  }
  let nextLocks: Lock[];
  try {
    nextLocks = applyLockChanges(locks, step.lock_changes);
  } catch (err) {
    return { ok: false, breaches: [], error: err instanceof Error ? err.message : String(err) };
  }
  return {
    ok: true,
    history: {
      past: [...h.past, h.present].slice(-DESIGN_HISTORY_LIMIT),
      present: { plan: next, locks: nextLocks },
      future: [],
    },
  };
}

export function undoDesign(h: DesignHistory): DesignHistory {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redoDesign(h: DesignHistory): DesignHistory {
  const [next, ...rest] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}
