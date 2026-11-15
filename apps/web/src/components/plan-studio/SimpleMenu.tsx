'use client';

import { Menu } from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import styles from './studio.module.css';

/** One button in the phone menu. `pressed` makes it a toggle (2D or 3D). */
export interface SimpleMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** Items with the same group sit side by side on one row (the 2D and 3D pair). */
  group?: string;
  /** The row's accessible name, on the first item of a group. */
  groupLabel?: string;
}

/**
 * BF-062 (D-BF-0620, REVIEW): the phone menu of the simple workspace. Under 768 px the top bar
 * keeps only the name, Undo and "Menu"; Redo, 2D or 3D, "Get drawings", "Read my plan as a list",
 * the project entries and "Advanced editing" move here. It is a full-width sheet from the bottom
 * holding a plain list of buttons (not an ARIA menu): focus goes to the first button when it
 * opens; Escape, a press outside or choosing a button closes it, and focus returns to "Menu".
 */
export function SimpleMenu({
  label,
  items,
  header,
  ref,
}: {
  label: string;
  items: readonly SimpleMenuItem[];
  /** Shown at the top of the sheet (the save status in words). */
  header?: ReactNode;
  /** The "Menu" button (the editor returns focus here after Advanced editing). */
  ref?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sheetId = useId();
  useImperativeHandle(ref, () => buttonRef.current as HTMLButtonElement);

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLButtonElement>('li button:not(:disabled)')?.focus();
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  // Rows: single items, or a group of items side by side.
  const rows: SimpleMenuItem[][] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (item.group && last?.[0]?.group === item.group) last.push(item);
    else rows.push([item]);
  }

  const button = (item: SimpleMenuItem) => (
    <button
      key={item.id}
      type="button"
      className={`${styles.simpleMenuItem} ${item.pressed ? styles.active : ''}`}
      disabled={item.disabled}
      aria-pressed={item.pressed === undefined ? undefined : item.pressed}
      onClick={() => {
        // Focus goes back to "Menu" first, so a dialog the item opens returns there.
        close();
        item.onSelect();
      }}
    >
      {item.label}
    </button>
  );

  return (
    <div className={styles.simpleMenu} ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.btn}
        aria-expanded={open}
        aria-controls={open ? sheetId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Menu size={16} aria-hidden="true" />
        {label}
      </button>
      {open ? (
        <div
          ref={sheetRef}
          id={sheetId}
          role="group"
          aria-label={label}
          className={styles.simpleMenuSheet}
          data-testid="simple-menu"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            close();
          }}
        >
          {header ? <div className={styles.simpleMenuHeader}>{header}</div> : null}
          <ul className={styles.simpleMenuList}>
            {rows.map((row) =>
              row.length > 1 || row[0]?.group ? (
                <li key={row[0]!.id}>
                  <span
                    className={styles.simpleMenuRow}
                    role="group"
                    aria-label={row[0]!.groupLabel}
                  >
                    {row.map(button)}
                  </span>
                </li>
              ) : (
                <li key={row[0]!.id}>{button(row[0]!)}</li>
              ),
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
