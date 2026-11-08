'use client';

import { useLayoutEffect, useRef } from 'react';
import styles from './studio.module.css';

export interface MenuItem {
  id: string;
  label: string;
  /** The shortcut for it, from the registry. */
  hint?: string;
  onSelect: () => void;
}

/**
 * The canvas context menu (DS-029): a `role="menu"` list opened by right-click at the pointer,
 * or by Shift+F10 or the Menu key at the selection. Arrow keys, Home and End move between items,
 * Enter or Space picks one, Escape or Tab closes it, and focus goes back to where it was. It is
 * placed with CSSOM properties set from script (allowed under the nonce CSP, unlike a style
 * attribute) and kept inside the window.
 */
export function ContextMenu({
  x,
  y,
  label,
  items,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    opener.current = document.activeElement;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth || r.width;
    const vh = window.innerHeight || r.height;
    const left = Math.max(0, Math.min(x, vw - r.width));
    const top = Math.max(0, Math.min(y, vh - r.height));
    el.style.setProperty('left', `${left}px`);
    el.style.setProperty('top', `${top}px`);
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
    // Placed once when opened.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = (restore = true) => {
    closeRef.current();
    // DS-030: the plan canvas is an SVG element, not an HTML one; both can take focus back.
    if (restore && (opener.current instanceof HTMLElement || opener.current instanceof SVGElement))
      opener.current.focus();
  };

  const move = (to: number) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next =
      to === Infinity ? all.length - 1 : to === -Infinity ? 0 : (i + to + all.length) % all.length;
    all[next]!.focus();
  };

  return (
    <ul
      ref={ref}
      className={styles.menu}
      role="menu"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowUp') move(-1);
        else if (e.key === 'Home') move(-Infinity);
        else if (e.key === 'End') move(Infinity);
        else if (e.key === 'Escape') close();
        else if (e.key === 'Tab') close(false);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it) => (
        <li key={it.id} role="none">
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={styles.menuItem}
            data-menu={it.id}
            onClick={() => {
              close();
              it.onSelect();
            }}
          >
            <span>{it.label}</span>
            {it.hint ? <span className={styles.kbd}>{it.hint}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
