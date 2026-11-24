'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { focusables, placeUnder } from './place';
import styles from './Popover.module.css';

/**
 * Popover (G-01): a button that opens a non-modal panel under itself (colour pickers, filters,
 * a listbox later). Focus moves into the panel; Escape or a press outside closes it, and
 * Escape returns focus to the button. The base under Menu and the future Listbox.
 */
export function Popover({
  label,
  trigger,
  triggerClassName,
  children,
}: {
  /** The panel's accessible name. */
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el || !button.current) return;
    placeUnder(el, button.current);
    (focusables(el)[0] ?? el).focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!el.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          className={styles.panel}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setOpen(false);
            button.current?.focus();
          }}
        >
          {children}
        </div>
      ) : null}
    </>
  );
}
