'use client';

import type { PlanScene } from '@tatva/contracts';
import { useState } from 'react';
import { Modal } from '../Modal';
import studio from '../studio.module.css';
import { ComparePanel, COMPARE_COPY } from './ComparePanel';
import styles from './editor3d.module.css';
import { timeText, type HistoryRow } from './history';

/**
 * AHS-P05.8 (doc 23 section 5.13): the History tab. The rows are the editor's one design history
 * (2D and 3D, every tool), newest first, each with who and when. Simple: the newest 10 changes,
 * Undo and Redo, and "Undo back to here". Professional: every change this session, "Compare with
 * now" (an engine comparison with two linked 3D views), and the account's saved versions (the
 * existing `VersionHistory`, where restore always makes a new version). A viewer sees the rows
 * only: undo and restore change the plan.
 */
export const HISTORY_COPY = {
  heading: 'Changes',
  empty: 'No changes yet. Each change you make in 2D or 3D is listed here, newest first.',
  you: 'You',
  undo: 'Undo',
  redo: 'Redo',
  undoTo: 'Undo back to here',
  redoTo: 'Redo up to here',
  undone: 'Undone',
  compare: 'Compare with now',
  versions: 'Saved versions',
  versionsHint: 'Compare and restore saved versions. Restoring makes a new version.',
  versionsSaveFirst:
    'Saved versions, compare and restore are kept for plans saved to your account.',
} as const;

export function HistoryPanel({
  rows,
  pro,
  viewOnly,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSteps,
  beforeOf,
  now,
  levelId,
  onVersions,
}: {
  /** Newest first, already cut to the mode's length. */
  rows: readonly HistoryRow[];
  pro: boolean;
  viewOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Undo (positive) or redo (negative) that many steps at once. */
  onSteps: (steps: number) => void;
  /** The plan just before a row's change, for compare. */
  beforeOf: (index: number) => PlanScene | null;
  now: PlanScene;
  levelId: string;
  /** Opens the account's saved versions (null: the plan is not on an account). */
  onVersions: (() => void) | null;
}) {
  const [comparing, setComparing] = useState<HistoryRow | null>(null);
  const before = comparing ? beforeOf(comparing.index) : null;
  return (
    <div className={styles.dockBody} data-testid="editor3d-history">
      <div className={styles.dockHead}>
        <h3 className={studio.h3}>{HISTORY_COPY.heading}</h3>
        {viewOnly ? null : (
          <span className={styles.dockActions}>
            <button type="button" className={studio.btn} disabled={!canUndo} onClick={onUndo}>
              {HISTORY_COPY.undo}
            </button>
            <button type="button" className={studio.btn} disabled={!canRedo} onClick={onRedo}>
              {HISTORY_COPY.redo}
            </button>
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className={styles.empty}>{HISTORY_COPY.empty}</p>
      ) : (
        <ol className={styles.rows} data-testid="editor3d-history-rows">
          {rows.map((r) => (
            <li key={r.index} className={styles.row} data-done={r.done}>
              <span className={styles.rowText}>
                <span>
                  {r.done ? null : <span className={styles.tag}>{HISTORY_COPY.undone}</span>}
                  {r.words}
                </span>
                <span className={studio.caption}>
                  {HISTORY_COPY.you}
                  {r.at ? `, ${timeText(r.at)}` : ''}
                </span>
              </span>
              <span className={styles.dockActions}>
                {viewOnly ? null : (
                  <button
                    type="button"
                    className={studio.btnGhost}
                    aria-label={`${r.done ? HISTORY_COPY.undoTo : HISTORY_COPY.redoTo}: ${r.words}`}
                    onClick={() => onSteps(r.steps)}
                  >
                    {r.done ? HISTORY_COPY.undoTo : HISTORY_COPY.redoTo}
                  </button>
                )}
                {pro && r.done ? (
                  <button
                    type="button"
                    className={studio.btnGhost}
                    aria-label={`${HISTORY_COPY.compare}: ${r.words}`}
                    onClick={() => setComparing(r)}
                  >
                    {HISTORY_COPY.compare}
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}
      {pro ? (
        onVersions ? (
          <p className={styles.dockHead}>
            <button type="button" className={studio.btn} onClick={onVersions}>
              {HISTORY_COPY.versions}
            </button>
            <span className={studio.caption}>{HISTORY_COPY.versionsHint}</span>
          </p>
        ) : (
          <p className={styles.empty}>{HISTORY_COPY.versionsSaveFirst}</p>
        )
      ) : null}
      <Modal
        open={Boolean(comparing && before)}
        title={COMPARE_COPY.title}
        onClose={() => setComparing(null)}
      >
        {comparing && before ? (
          <ComparePanel before={before} after={now} levelId={levelId} words={comparing.words} />
        ) : null}
      </Modal>
    </div>
  );
}
