'use client';

import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import styles from './studio.module.css';

/** A native <dialog> (focus trap, Esc to close, focus returns to the opener). */
export function Modal({
  open,
  title,
  onClose,
  wide = false,
  sheet = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  wide?: boolean;
  /** BF-130: under 768 px the dialog is a full-height sheet from the bottom. */
  sheet?: boolean;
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
      // DS-030: the opener may be the plan canvas, an SVG element.
      if (opener.current instanceof HTMLElement || opener.current instanceof SVGElement)
        opener.current.focus();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${wide ? styles.dialogWide : ''} ${sheet ? styles.dialogSheet : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <div className={styles.dialogBody}>
          <div className={styles.between}>
            <h2 id={titleId} className={styles.h2}>
              {title}
            </h2>
            <button type="button" className={styles.iconBtn} aria-label="Close" onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
