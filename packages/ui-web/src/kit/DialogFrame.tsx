'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { restoreFocus } from './place';
import styles from './DialogFrame.module.css';

/**
 * DialogFrame (G-01): the kit's generic dialog on the native <dialog> element. showModal() makes
 * the page inert and keeps focus inside; Escape (the dialog's cancel) calls `onClose`; focus
 * returns to the opener, which may be an SVG element such as the plan canvas. The body renders
 * only while open. `classNames` lets a surface keep its own look while the behaviour is the
 * kit's (Plan Studio's Modal); the kit look is the default.
 */
export function DialogFrame({
  open,
  title,
  onClose,
  closeLabel = 'Close',
  closeIcon,
  classNames = {},
  role = 'dialog',
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  closeLabel?: string;
  /** The close button's icon (G-02 icon later); the label is its accessible name. */
  closeIcon?: ReactNode;
  classNames?: { dialog?: string; body?: string; header?: string; title?: string; close?: string };
  role?: 'dialog' | 'alertdialog';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
      restoreFocus(opener.current);
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      className={classNames.dialog ?? styles.dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <div className={classNames.body ?? styles.body}>
          <div className={classNames.header ?? styles.header}>
            <h2 id={titleId} className={classNames.title ?? styles.title}>
              {title}
            </h2>
            <button
              type="button"
              className={classNames.close ?? styles.close}
              aria-label={closeLabel}
              onClick={onClose}
            >
              {closeIcon ?? closeLabel}
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
