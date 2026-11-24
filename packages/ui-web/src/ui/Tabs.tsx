'use client';

import { useRef, type KeyboardEvent } from 'react';
import styles from './display.module.css';

/**
 * Tabs (kit 40.22): sections of one record, never site navigation. 44 high labels, 15/20 500,
 * inactive secondary, active primary with a 2 px bronze underline on a 1 px baseline, gap 24.
 * A real tablist: arrow keys, Home and End move between tabs; the panel uses
 * `tabPanelId(idPrefix, key)` and `tabId(idPrefix, key)` to stay linked.
 */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  idPrefix,
}: {
  label: string;
  tabs: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  idPrefix: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.key === value);
    const last = tabs.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (i - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next]!.key);
    refs.current[next]?.focus();
  }
  return (
    <div role="tablist" aria-label={label} className={styles.tabs} onKeyDown={onKey}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={tabId(idPrefix, t.key)}
            aria-selected={on}
            aria-controls={tabPanelId(idPrefix, t.key)}
            tabIndex={on ? 0 : -1}
            className={styles.tab}
            onClick={() => onChange(t.key)}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export const tabId = (prefix: string, key: string) => `${prefix}-tab-${key}`;
export const tabPanelId = (prefix: string, key: string) => `${prefix}-panel-${key}`;
