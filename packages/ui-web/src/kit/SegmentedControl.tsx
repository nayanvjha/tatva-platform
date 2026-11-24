'use client';

import { useRef } from 'react';
import type { SegmentedOption } from '../types';
import styles from './SegmentedControl.module.css';

/**
 * SegmentedControl (G-01): a radio group drawn as joined segments. One tab stop (the chosen
 * segment); arrow keys move and choose, Home and End jump. Replaces Plan Studio's ModeSwitch.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (i: number) => {
    const o = options[i];
    if (!o) return;
    onChange(o.value);
    refs.current[i]?.focus();
  };
  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div role="radiogroup" aria-label={label} className={styles.group}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={i === current ? 0 : -1}
          disabled={disabled}
          className={styles.segment}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const n = options.length;
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') pick((i + 1) % n);
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') pick((i - 1 + n) % n);
            else if (e.key === 'Home') pick(0);
            else if (e.key === 'End') pick(n - 1);
            else return;
            e.preventDefault();
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
