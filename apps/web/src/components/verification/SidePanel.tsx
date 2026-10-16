'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from '../ui/Button';
import styles from './verification.module.css';

/**
 * The side panel (ADM-24 x-panel) for the public profile preview: a modal <dialog> on the
 * right, the title and a close button in its head, the scrolling body and a footer with
 * "Close preview". Esc closes it and focus returns to the control that opened it.
 */
export function SidePanel({
  open,
  title,
  closeLabel = 'Close preview',
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  closeLabel?: string;
  onClose: () => void;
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
      (opener.current as HTMLElement | null)?.focus?.();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={styles.panel}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <>
          <div className={styles.panelHead}>
            <h2 id={titleId} className="t-title-3">
              {title}
            </h2>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={closeLabel}
              onClick={onClose}
            >
              <X size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            </button>
          </div>
          <div className={styles.panelBody}>{children}</div>
          <div className={styles.panelFoot}>
            <Button variant="secondary" size="sm" onClick={onClose}>
              {closeLabel}
            </Button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
