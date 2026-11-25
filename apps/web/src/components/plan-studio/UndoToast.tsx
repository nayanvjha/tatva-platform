'use client';

import { ActionToast } from '@tatva/ui-web/kit/ActionToast';
import styles from './studio.module.css';

export const UNDO_TOAST_COPY = {
  'toast.changed': 'Changed: {summary}.',
  'top.undo': 'Undo',
} as const;

/** D-BF-0734 (REVIEW; an estimate): long enough for a beginner to read and reach Undo. */
export const UNDO_TOAST_MS = 8_000;

/**
 * "Changed: <summary>." with the summary's own closing full stop removed. BF-091: a summary that
 * already says what happened ("Added King-size bed.") is shown as it is.
 */
export const changedText = (summary: string) =>
  /^Added /.test(summary.trim())
    ? `${summary.trim().replace(/[.!?]+$/, '')}.`
    : UNDO_TOAST_COPY['toast.changed'].replace('{summary}', summary.trim().replace(/[.!?]+$/, ''));

/**
 * BF-073 (item 10), on the kit ActionToast since G-01: after each Apply, "Changed: <summary>." with Undo for eight seconds. It is a
 * `status` region; the timer waits while the pointer is over it or Undo has keyboard focus, so
 * the button never disappears from under the person. A new change replaces it (a new `key`).
 */
export function UndoToast({
  toast,
  onUndo,
  onDone,
}: {
  toast: { key: number; summary: string } | null;
  onUndo: () => void;
  onDone: () => void;
}) {
  // G-01: the kit ActionToast carries the Undo action, the 8 s hold and the status region; the
  // Studio keeps its own placement classes and the test id.
  return (
    <ActionToast
      message={toast ? changedText(toast.summary) : null}
      messageKey={toast?.key ?? null}
      actionLabel={UNDO_TOAST_COPY['top.undo']}
      onAction={onUndo}
      onDone={onDone}
      durationMs={UNDO_TOAST_MS}
      className={styles.undoToast}
      actionClassName={styles.undoToastBtn}
      testId="undo-toast"
    />
  );
}
