'use client';

import { useEffect, useRef, useState } from 'react';
import toastStyles from '../ui/toast.module.css';

/** With an action a toast stays 8000 ms and waits while hovered or focused (04 section 11). */
export const ACTION_TOAST_MS = 8_000;

/**
 * ActionToast (G-01): a controlled toast with one action (Undo), for surfaces that own their own
 * queue (Plan Studio's "Changed: ... Undo"). A `status` region; the timer waits while the pointer
 * is over it or the action has focus, so the button never disappears from under the person. A
 * new message replaces the old one (a new `messageKey`). Text only.
 */
export function ActionToast({
  message,
  messageKey,
  actionLabel,
  onAction,
  onDone,
  durationMs = ACTION_TOAST_MS,
  className,
  actionClassName,
  testId,
}: {
  message: string | null;
  messageKey: number | string | null;
  actionLabel: string;
  onAction: () => void;
  onDone: () => void;
  durationMs?: number;
  className?: string;
  actionClassName?: string;
  testId?: string;
}) {
  const [held, setHeld] = useState(false);
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });
  useEffect(() => {
    if (messageKey === null || held) return;
    const t = setTimeout(() => doneRef.current(), durationMs);
    return () => clearTimeout(t);
  }, [messageKey, held, durationMs]);
  if (message === null) return null;
  return (
    <div
      className={className ?? toastStyles.toast}
      role="status"
      data-testid={testId}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{message}</span>
      <button
        type="button"
        className={actionClassName ?? toastStyles.action}
        onClick={() => {
          setHeld(false);
          onAction();
          onDone();
        }}
      >
        {actionLabel}
      </button>
    </div>
  );
}
