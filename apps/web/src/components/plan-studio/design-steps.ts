import type { Lock, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  checkLocks,
  DESIGN_HISTORY_LIMIT,
  type DesignHistory,
  type DesignStep,
  PlanCommandError,
  type PlanCommand,
  plotLockBreaches,
  runDesign,
} from '@tatva/design';

/**
 * BF-073 (item 5; D-BF-0731, REVIEW): the editor keeps BF-070's design history, each entry the
 * plan AND its locks, so Undo and Redo restore both. These helpers keep the editor's old call
 * shapes (run, amend, push) on top of `runDesign`: every direct edit, in Simple or Advanced, is
 * checked against the locks in force, and a refused edit throws `PlanCommandError` with the
 * breach sentence, which the editor shows in its hint line. Pure.
 */

const list = (cs: PlanCommand | readonly PlanCommand[]): PlanCommand[] =>
  Array.isArray(cs) ? [...(cs as readonly PlanCommand[])] : [cs as PlanCommand];

/** One step (plan commands and lock changes) as one entry; throws with the reason when refused. */
export function runDesignStep(h: DesignHistory, step: DesignStep): DesignHistory {
  const r = runDesign(h, step);
  if (!r.ok)
    throw new PlanCommandError(
      r.error ?? r.breaches[0]?.message ?? 'That change could not be made.',
    );
  // A step that changed nothing adds no entry (as `pushPlan` did).
  const next = r.history;
  if (next !== h && next.present.plan === h.present.plan && !step.lock_changes.length) return h;
  return next;
}

/** Plan commands as one entry, locks unchanged (the old `runPlan`). */
export function runPlanStep(
  h: DesignHistory,
  cs: PlanCommand | readonly PlanCommand[],
): DesignHistory {
  return runDesignStep(h, { commands: list(cs), lock_changes: [] });
}

/** Commands folded into the current entry (a held arrow key is one undo step); lock-checked. */
export function amendPlanStep(
  h: DesignHistory,
  cs: PlanCommand | readonly PlanCommand[],
): DesignHistory {
  if (!h.past.length) return runPlanStep(h, cs);
  const { plan, locks } = h.present;
  const commands = list(cs);
  const next = applyPlanCommands(plan, commands);
  if (next === plan) return h;
  const breach = [...plotLockBreaches(commands, locks), ...checkLocks(plan, next, locks)][0];
  if (breach) throw new PlanCommandError(breach.message);
  return { ...h, present: { plan: next, locks }, future: [] };
}

/**
 * A whole plan as one entry (a duplicate, kept dimensions, found walls, a restored version or a
 * chosen design), with its locks (default: the locks in force). Checked against the locks in
 * force unless `locks` is given (a chosen design brings its own rebound locks).
 */
export function pushDesign(
  h: DesignHistory,
  plan: PlanScene,
  locks?: readonly Lock[],
): DesignHistory {
  if (plan === h.present.plan && !locks) return h;
  if (!locks) {
    const breach = checkLocks(h.present.plan, plan, h.present.locks)[0];
    if (breach) throw new PlanCommandError(breach.message);
  }
  return {
    past: [...h.past, h.present].slice(-DESIGN_HISTORY_LIMIT),
    present: { plan, locks: locks ? [...locks] : h.present.locks },
    future: [],
  };
}
