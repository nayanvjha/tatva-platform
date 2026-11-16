'use client';

import { useEffect, useRef, useState } from 'react';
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
 * BF-073 (item 10): after each Apply, "Changed: <summary>." with Undo for eight seconds. It is a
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
  const [held, setHeld] = useState(false);
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });
  const key = toast?.key ?? null;
  useEffect(() => {
    if (key === null || held) return;
    const t = setTimeout(() => doneRef.current(), UNDO_TOAST_MS);
    return () => clearTimeout(t);
  }, [key, held]);
  if (!toast) return null;
  return (
    <div
      className={styles.undoToast}
      role="status"
      data-testid="undo-toast"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{changedText(toast.summary)}</span>
      <button
        type="button"
        className={styles.undoToastBtn}
        onClick={() => {
          setHeld(false);
          onUndo();
          onDone();
        }}
      >
        {UNDO_TOAST_COPY['top.undo']}
      </button>
    </div>
  );
}
