'use client';

import { ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import styles from './studio.module.css';

/** One entry of the project menu. BF-080's "Download my project" and "Open a project file" are two. */
export interface ProjectMenuEntry {
  id: string;
  label: string;
  onSelect: () => void;
}

/**
 * BF-060 (D-BF-0601, REVIEW): the project menu of the simple workspace, opened by "Project" at
 * every width (a sheet from the bottom on a phone). It takes its entries as a list, so later
 * prompts add entries without changing it. A real menu button: `aria-haspopup`,
 * `aria-expanded`, arrow keys, Home and End, Escape closes and returns focus to the button.
 */
export function ProjectMenu({
  label,
  entries,
}: {
  label: string;
  entries: readonly ProjectMenuEntry[];
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const focusAt = useRef<number | 'last'>(0);
  const menuId = useId();

  const items = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);

  // Focus moves into the menu when it opens (first or last entry, by the key that opened it).
  useEffect(() => {
    if (!open) return;
    const list = items();
    const at = focusAt.current === 'last' ? list.length - 1 : focusAt.current;
    list[at]?.focus();
  }, [open]);

  // A press outside closes it (focus stays where the press put it).
  useEffect(() => {
    if (!open) return;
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

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusAt.current = e.key === 'ArrowUp' ? 'last' : 0;
      setOpen(true);
    }
  };

  const onMenuKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const list = items();
    const i = list.findIndex((el) => el === document.activeElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      setOpen(false);
      return;
    } else return;
    e.preventDefault();
  };

  return (
    <div className={styles.projectMenu} ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.btn}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          focusAt.current = 0;
          setOpen((o) => !o);
        }}
        onKeyDown={onButtonKey}
      >
        {label}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open ? (
        <ul
          ref={listRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className={styles.projectMenuList}
          onKeyDown={onMenuKey}
        >
          {entries.map((entry) => (
            <li key={entry.id} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={styles.projectMenuItem}
                onClick={() => {
                  // Focus goes back to "Project" first, so a dialog the entry opens returns there.
                  close();
                  entry.onSelect();
                }}
              >
                {entry.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
