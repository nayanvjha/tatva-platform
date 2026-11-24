'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { MenuItemProps } from '../types';
import styles from './Menu.module.css';
import { isEditable, placeAt, placeUnder, restoreFocus } from './place';
import { renderIconSlot } from './icon-slot';

export type MenuItemDef = MenuItemProps;

const TYPEAHEAD_MS = 500;

/**
 * The menu surface (G-01): a `role="menu"` list, placed at a point (context menu) or under an
 * anchor (menu button), kept inside the window. Focus goes to the first item; arrow keys wrap,
 * Home and End jump, typing letters jumps to the next item that starts with them (type-ahead),
 * Enter or Space picks one, Escape closes and returns focus, Tab closes without moving focus
 * back, and a press outside closes it. Text only: labels are strings, never HTML.
 */
export function MenuSurface({
  label,
  items,
  x = 0,
  y = 0,
  anchor,
  onClose,
  id,
}: {
  label: string;
  items: readonly MenuItemDef[];
  x?: number;
  y?: number;
  /** Place under this element instead of at (x, y). */
  anchor?: RefObject<Element | null>;
  onClose: () => void;
  id?: string;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  const typed = useRef({ text: '', at: 0 });
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    opener.current = document.activeElement;
    const el = ref.current;
    if (!el) return;
    if (anchor?.current) placeUnder(el, anchor.current);
    else placeAt(el, x, y);
    el.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    const away = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
    // Placed once when opened.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = (restore = true) => {
    closeRef.current();
    if (restore) restoreFocus(opener.current);
  };

  const enabled = () =>
    [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].filter(
      (b) => b.getAttribute('aria-disabled') !== 'true',
    );

  const move = (to: number) => {
    const all = enabled();
    if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next =
      to === Infinity ? all.length - 1 : to === -Infinity ? 0 : (i + to + all.length) % all.length;
    all[next]!.focus();
  };

  const typeAhead = (key: string, now: number) => {
    const t = typed.current;
    t.text = now - t.at > TYPEAHEAD_MS ? key : t.text + key;
    t.at = now;
    const all = enabled();
    const start = all.indexOf(document.activeElement as HTMLElement);
    const order = [...all.slice(start + 1), ...all.slice(0, start + 1)];
    const search = t.text.toLocaleLowerCase();
    const hit =
      order.find((b) => (b.dataset.label ?? '').toLocaleLowerCase().startsWith(search)) ??
      (search.length > 1
        ? order.find((b) => (b.dataset.label ?? '').toLocaleLowerCase().startsWith(key))
        : undefined);
    hit?.focus();
  };

  return (
    <ul
      ref={ref}
      id={id}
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
        else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey)
          typeAhead(e.key.toLocaleLowerCase(), e.timeStamp);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it) => (
        <li key={it.id} role="none">
          {it.separatorBefore ? <div role="separator" className={styles.separator} /> : null}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`${styles.item} ${it.destructive ? styles.destructive : ''}`}
            data-menu={it.id}
            data-label={it.label}
            aria-disabled={it.disabled || undefined}
            onClick={() => {
              if (it.disabled) return;
              close();
              it.onSelect();
            }}
          >
            {it.icon ? (
              <span className={styles.icon} aria-hidden="true">
                {renderIconSlot(it.icon, 16)}
              </span>
            ) : null}
            <span className={styles.label}>{it.label}</span>
            {it.hint ? <span className={styles.hint}>{it.hint}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A menu button (G-01): a button with aria-haspopup that opens the menu under itself on click,
 * Enter, Space or ArrowDown (ArrowUp opens with the last item focused is not offered: the first
 * item is always focused). Closing returns focus to the button.
 */
export function Menu({
  label,
  items,
  trigger,
  triggerClassName,
}: {
  /** The menu's accessible name (and the button's, unless `trigger` holds visible text). */
  label: string;
  items: readonly MenuItemDef[];
  /** What the button shows: an icon or words. */
  trigger: ReactNode;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  return (
    <>
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={typeof trigger === 'string' ? undefined : label}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open ? (
        <MenuSurface
          id={menuId}
          label={label}
          items={items}
          anchor={button}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * Context-menu mode (G-01): wraps a region; right click opens the menu at the pointer, and
 * Shift+F10 or the Menu key opens it at the focused element. Inside a text field, select or
 * editable text the browser's own menu and keys are left alone.
 */
export function ContextMenu({
  label,
  items,
  children,
}: {
  label: string;
  items: readonly MenuItemDef[];
  children: ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <div
      className={styles.region}
      onContextMenu={(e) => {
        if (isEditable(e.target)) return;
        e.preventDefault();
        setAt({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        const menuKey = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
        if (!menuKey || isEditable(e.target)) return;
        e.preventDefault();
        const r = (e.target as Element).getBoundingClientRect();
        setAt({ x: r.left, y: r.bottom });
      }}
    >
      {children}
      {at ? (
        <MenuSurface label={label} items={items} x={at.x} y={at.y} onClose={() => setAt(null)} />
      ) : null}
    </div>
  );
}
