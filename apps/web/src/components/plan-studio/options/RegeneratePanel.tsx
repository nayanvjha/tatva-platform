'use client';

import type {
  HomeRequirements,
  Lock,
  PlanBrief,
  PlanScene,
  RegeneratePreference,
} from '@tatva/contracts';
import {
  applyLockChanges,
  type LockChange,
  cannotFitView,
  emptyRequirements,
  keptWords,
  regenerateHome,
  type RegenerateResult,
  removeLockQuestion,
  currentOption,
} from '@tatva/design';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  readPlanLocks,
  readPlanRegenerate,
  readPlanRequirements,
  writePlanLocks,
  writePlanRegenerate,
} from '../conversation/draft-store';
import { HONESTY_LABELS } from '../honesty';
import { Modal } from '../Modal';
import { addVersion, listVersions } from '../store';
import { OPTIONS_COPY as C, fill } from './copy';
import { OptionCards } from './OptionCards';
import { requirementsHash, toStored } from './options-state';
import { RegenerateBar } from './RegenerateBar';
import {
  emptyRegenerate,
  nextVariation,
  type RegenerateDraft,
  type StoredRegenOption,
  storedResult,
} from './regenerate-state';
import styles from './options.module.css';

type Status =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'error' }
  | { kind: 'blocked'; message: string; lock: Lock | null }
  | { kind: 'question'; text: string }
  | { kind: 'no_layouts'; heading: string; sentence: string; cause: string | null };

/** Saves `scene` as a version unless the newest version is already the same plan (item 12). */
export async function saveVersionOnce(planId: string, label: string, scene: PlanScene) {
  try {
    const versions = await listVersions(planId);
    const newest = versions[0];
    if (newest && JSON.stringify(newest.scene) === JSON.stringify(scene)) return;
    await addVersion(planId, label, scene);
  } catch {
    /* Storage blocked: the plan itself is still saved by the editor. */
  }
}

/** The answer of one run as the screen shows it (nothing is kept for a refusal). */
export function statusOf(
  r: RegenerateResult,
  locks: readonly Lock[],
  units: HomeRequirements['units'],
): Status {
  if (r.ok) return { kind: 'idle' };
  switch (r.kind) {
    case 'blocked':
      return {
        kind: 'blocked',
        message: r.message,
        lock: locks.find((l) => l.id === r.lock_id) ?? null,
      };
    case 'question':
      return { kind: 'question', text: r.question };
    case 'refused':
      return { kind: 'blocked', message: r.message, lock: null };
    case 'no_layouts': {
      if ('cannot_fit' in r.home) {
        const v = cannotFitView(r.home.cannot_fit, units);
        if (r.home.cannot_fit.cause === 'too_long') return { kind: 'error' };
        return {
          kind: 'no_layouts',
          heading: v.heading,
          sentence: v.sentence,
          cause: r.cause_preference === 'lower_cost' ? C['regen.lower_cost_cause'] : null,
        };
      }
      return { kind: 'error' };
    }
  }
}

/**
 * BF-051: "Show me other designs" under the plan in the Simple editor (spec item 10). It runs
 * `regenerateHome` in the browser with the plan's requirements, every active lock and the chosen
 * chips; new designs show beside the current one (first, marked), never in its place. Choosing
 * one saves the previous design as a version, replaces the plan as one undoable step (the
 * editor's history) and stores the option's rebound locks; Undo brings the old locks back with
 * the old plan. Unsaved edits are saved as a version before a run starts (item 12). The state is
 * kept with the plan's conversation (`draft-store.ts`), never in plan storage.
 */
export function RegeneratePanel({
  planId,
  plan,
  locks: locksIn,
  onLocks,
  onReplace,
  onDesigns,
  request = null,
}: {
  planId: string;
  plan: PlanScene;
  /**
   * BF-073: the locks in force, from the editor's design history. Without it (tests, older
   * callers) the panel reads and writes them through `draft-store.ts` as before.
   */
  locks?: readonly Lock[];
  /** BF-073: a lock change ("Stop keeping") as one step of the editor's design history. */
  onLocks?: (changes: LockChange[]) => void;
  /** A chosen design and the locks rebound to it, as one step of the editor's history. */
  onReplace: (scene: PlanScene, locks?: readonly Lock[]) => void;
  /** New designs are ready to look at (the phone sheet rises to show them). */
  onDesigns?: () => void;
  /**
   * BF-072: new designs asked for in words ("show me another design"); a new `key` runs once with
   * these preferences and the locks as stored now (the sentence may have just added one).
   */
  request?: { key: number; prefer: RegeneratePreference[] } | null;
}) {
  const requirements: HomeRequirements = readPlanRequirements(planId) ?? {
    ...emptyRequirements(),
    units: plan.display_units,
  };
  const brief: PlanBrief | null = plan.brief ?? null;
  const hash = requirementsHash(requirements);
  const [ownLocks, setLocks] = useState<Lock[]>(() => readPlanLocks(planId));
  const locks: Lock[] = locksIn ? [...locksIn] : ownLocks;
  const [state, setState] = useState<RegenerateDraft>(() => {
    const s = readPlanRegenerate(planId) ?? emptyRegenerate();
    // Designs made from other requirements are cleared.
    return s.lastResult && s.lastResult.requirementsHash !== hash ? { ...s, lastResult: null } : s;
  });
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [confirm, setConfirm] = useState<Lock | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // Choices made here, so Undo and Redo in the editor bring the matching locks back.
  const choices = useRef<
    { before: PlanScene; beforeLocks: Lock[]; after: PlanScene; afterLocks: Lock[] }[]
  >([]);

  useEffect(() => {
    if (locksIn) return; // BF-073: the editor's history brings the locks back with the plan.
    for (const c of choices.current) {
      const next = plan === c.before ? c.beforeLocks : plan === c.after ? c.afterLocks : null;
      if (next) {
        writePlanLocks(planId, next);
        setLocks(next);
        return;
      }
    }
  }, [plan, planId, locksIn]);

  const save = (next: RegenerateDraft) => {
    setState(next);
    writePlanRegenerate(planId, next);
  };

  const current = useMemo(() => toStored(currentOption(plan)), [plan]);
  const units = requirements.units;
  const kept = locks.map((l) => keptWords(l, plan));

  const run = (preferNow: RegeneratePreference[] = state.prefer) => {
    if (!brief) return;
    const variation = nextVariation(state.variation);
    const base = { ...state, prefer: preferNow };
    // BF-072: locks may have been added in the conversation since this panel read them.
    const locks = locksIn ? [...locksIn] : readPlanLocks(planId);
    if (!locksIn) setLocks(locks);
    setStatus({ kind: 'working' });
    setSaid(null);
    void saveVersionOnce(planId, C['regen.version_before'], plan).then(() => {
      window.setTimeout(() => {
        const state = base;
        try {
          const r = regenerateHome(
            { requirements, plan, locks, brief },
            { keep: locks.map((l) => l.id), prefer: state.prefer, variation },
          );
          if (r.ok) {
            save({ ...state, variation, lastResult: storedResult(r, hash) });
            setStatus({ kind: 'idle' });
            onDesigns?.();
          } else {
            save({ ...state, variation, lastResult: null });
            setStatus(statusOf(r, locks, units));
          }
        } catch {
          setStatus({ kind: 'error' });
        }
      }, 0);
    });
  };

  const choose = (o: StoredRegenOption) => {
    const before = plan;
    const beforeLocks = locks;
    void saveVersionOnce(planId, C['regen.version_replaced'], before);
    save({ ...state, lastResult: null });
    setSaid(C['regen.chosen']);
    if (locksIn) {
      // BF-073: the plan and its rebound locks are one entry of the editor's design history.
      onReplace(o.scene, o.rebound);
      return;
    }
    choices.current.push({ before, beforeLocks, after: o.scene, afterLocks: o.rebound });
    writePlanLocks(planId, o.rebound);
    setLocks(o.rebound);
    onReplace(o.scene);
  };

  const stopKeeping = (lock: Lock) => {
    const change: LockChange = { op: 'remove', lock_id: lock.id };
    if (locksIn && onLocks) onLocks([change]);
    else {
      const next = applyLockChanges(locks, [change]);
      writePlanLocks(planId, next);
      setLocks(next);
    }
    setConfirm(null);
    setStatus({ kind: 'idle' });
  };

  // BF-072: a request in words runs once per key (the latest `run`, through a ref).
  const runRef = useRef(run);
  useLayoutEffect(() => {
    runRef.current = run;
  });
  const seenRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!request || request.key === seenRequest.current) return;
    seenRequest.current = request.key;
    runRef.current(request.prefer);
  }, [request]);

  if (!brief) return null;
  const last = state.lastResult;
  const working = status.kind === 'working';
  return (
    <section className={styles.regenPanel} aria-label={C['regen.button']} data-regenerate="">
      <RegenerateBar
        prefer={state.prefer}
        onPrefer={(prefer: RegeneratePreference[]) => save({ ...state, prefer })}
        onRun={() => run()}
        kept={kept}
        busy={working}
      />
      {said ? (
        <p className={styles.honest} role="status">
          {said}
        </p>
      ) : null}
      {working ? (
        <div className={styles.state} role="status">
          <p>
            {kept.length
              ? fill(C['regen.working'], { kept: kept.join(', ') })
              : C['regen.working_plain']}
          </p>
          <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
        </div>
      ) : null}
      {status.kind === 'error' ? (
        <div className={styles.state} role="alert">
          <p>{C['regen.error']}</p>
          <button type="button" className={styles.btn} onClick={() => run()}>
            {C['common.retry']}
          </button>
        </div>
      ) : null}
      {status.kind === 'question' ? (
        <div className={styles.state} role="status">
          <p>{status.text}</p>
        </div>
      ) : null}
      {status.kind === 'blocked' ? (
        <div className={styles.state} role="status">
          <p>{status.message}</p>
          {status.lock ? (
            <button type="button" className={styles.btn} onClick={() => setConfirm(status.lock)}>
              {fill(C['regen.stop_keeping'], {
                thing: `the ${keptWords(status.lock, plan)}`,
              })}
            </button>
          ) : null}
        </div>
      ) : null}
      {status.kind === 'no_layouts' ? (
        <div className={styles.state} role="status">
          <h2 className={styles.title}>{status.heading}</h2>
          {status.cause ? <p>{status.cause}</p> : null}
          <p>{status.sentence}</p>
          <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
        </div>
      ) : null}
      {last && last.options.length && !working ? (
        <>
          <OptionCards
            key={`${state.variation}-${last.options.map((o) => o.key).join('')}`}
            options={last.options}
            units={units}
            requirements={requirements}
            current={current}
            changes={Object.fromEntries(last.options.map((o) => [o.key, o.changes]))}
            onChoose={(o) => choose(o as StoredRegenOption)}
            onKeepCurrent={() => save({ ...state, lastResult: null })}
          />
          {last.notes.map((n) => (
            <p key={n} className={styles.honest}>
              {n}
            </p>
          ))}
        </>
      ) : null}
      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm ? removeLockQuestion(confirm, plan) : ''}
      >
        <div className={styles.regenActions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => confirm && stopKeeping(confirm)}
          >
            {C['regen.confirm_yes']}
          </button>
          <button type="button" className={styles.btn} onClick={() => setConfirm(null)}>
            {C['regen.confirm_no']}
          </button>
        </div>
      </Modal>
    </section>
  );
}
