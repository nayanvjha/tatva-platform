'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { focusables, restoreFocus } from './place';
import styles from './Sheet.module.css';

/**
 * Side sheet (G-01; the web half of the phone BottomSheet): from the right, 400 or 480 wide,
 * square, with a scrim. Modal: focus moves into it, Tab and Shift+Tab stay inside, Escape, the
 * scrim and Close shut it, and focus returns to the element that opened it.
 */
export function Sheet({
  open,
  title,
  onClose,
  wide = false,
  closeLabel = 'Close',
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  wide?: boolean;
  closeLabel?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const el = ref.current;
    if (el) (focusables(el)[0] ?? el).focus();
    const back = opener.current;
    return () => restoreFocus(back);
  }, [open]);

  if (!open) return null;
  return (
    <>
      <div className={styles.scrim} aria-hidden="true" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`${styles.sheet} ${wide ? styles.wide : ''}`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key !== 'Tab' || !ref.current) return;
          const all = focusables(ref.current);
          if (!all.length) {
            e.preventDefault();
            return;
          }
          const first = all[0]!;
          const last = all[all.length - 1]!;
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button type="button" className={styles.close} onClick={onClose}>
            {closeLabel}
          </button>
        </div>
        <div className={styles.body}>{children}</div>
      </div>
    </>
  );
}
