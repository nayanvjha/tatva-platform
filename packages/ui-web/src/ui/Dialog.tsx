'use client';

import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './ui.module.css';

/**
 * Dialog (06 §12.32, kit K.dialog and K.reason) on the native <dialog> element: showModal() makes
 * the page inert and keeps focus inside; Esc and the backdrop close it except while submitting;
 * focus returns to the element that opened it. Destructive dialogs are alertdialogs and focus
 * Cancel first. Order inside: title, what happens, the error (if any), the fields, the buttons,
 * then an optional caption under the buttons. While submitting the confirm shows its participle
 * ("Publishing") and the dialog cannot be dismissed.
 */
export function Dialog({
  open,
  title,
  body,
  confirmLabel,
  confirmLoadingLabel,
  onConfirm,
  onConfirmBlocked,
  onClose,
  destructive = false,
  submitting = false,
  confirmDisabled = false,
  error,
  footnote,
  notice,
  children,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  confirmLoadingLabel?: string;
  onConfirm: () => void;
  /** Pressed while the confirm is not ready: show what is missing. */
  onConfirmBlocked?: () => void;
  onClose: () => void;
  destructive?: boolean;
  submitting?: boolean;
  /** Keeps the confirm button inactive until the fields inside are valid. */
  confirmDisabled?: boolean;
  error?: string | null;
  footnote?: ReactNode;
  /** A Banner above the title: a failed save or a rule the server named (ADM-24 dialogs). */
  notice?: ReactNode;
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
      aria-describedby={body ? bodyId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !submitting) onClose();
      }}
    >
      <div className={styles.dialogBody}>
        {notice}
        <h2 id={titleId} className="t-title-2">
          {title}
        </h2>
        {body ? (
          <p id={bodyId} className={styles.dialogText}>
            {body}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className={styles.dialogError}>
            <CircleAlert size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
        {children}
        <div className={styles.dialogActions}>
          <Button ref={cancelRef} variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'destructive-confirm' : 'primary'}
            onClick={onConfirm}
            onInactiveClick={onConfirmBlocked}
            loading={submitting}
            loadingLabel={confirmLoadingLabel}
            disabled={confirmDisabled}
          >
            {confirmLabel}
          </Button>
        </div>
        {footnote ? <p className={styles.dialogFootnote}>{footnote}</p> : null}
      </div>
    </dialog>
  );
}
