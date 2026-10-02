'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './ui.module.css';

/**
 * Dialog (06 §12.32) on the native <dialog> element: showModal() makes the page inert and keeps
 * focus inside; Esc and the backdrop close it except while submitting; focus returns to the
 * element that opened it. Destructive dialogs focus Cancel first.
 */
export function Dialog({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onClose,
  destructive = false,
  submitting = false,
  confirmDisabled = false,
  error,
  children,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  destructive?: boolean;
  submitting?: boolean;
  /** Keeps the confirm button inactive until the fields inside are valid. */
  confirmDisabled?: boolean;
  error?: string | null;
  /** Fields between the text and the actions, e.g. the reason (08 §4.1.4). */
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      if (destructive) cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      (opener.current as HTMLElement | null)?.focus?.();
    }
  }, [open, destructive]);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      role={destructive ? 'alertdialog' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !submitting) onClose();
      }}
    >
      <div className={styles.dialogBody}>
        <h2 id={titleId} className="t-title-2">
          {title}
        </h2>
        <p id={bodyId} className={styles.dialogText}>
          {body}
        </p>
        {children}
        {error ? (
          <p role="alert" className={styles.dialogError}>
            {error}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <Button ref={cancelRef} variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'destructive-confirm' : 'primary'}
            onClick={onConfirm}
            loading={submitting}
            disabled={confirmDisabled}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
