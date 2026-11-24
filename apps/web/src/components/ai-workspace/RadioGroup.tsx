'use client';

import { useRef, type KeyboardEvent } from 'react';
import styles from './workspace.module.css';

// ---- a single-choice group with roving focus and arrow keys --------------------------------------

export interface Choice<T> {
  value: T;
  label: string;
}

export function RadioGroup<T>({
  label: groupLabel,
  choices,
  value,
  onChange,
  disabled,
  kind = 'chip',
  describedBy,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  kind?: 'chip' | 'segment' | 'tile' | 'point' | 'compact';
  describedBy?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(
    0,
    choices.findIndex((c) => Object.is(c.value, value)),
  );
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    const next = to ?? (i + step + choices.length) % choices.length;
    refs.current[next]?.focus();
    if (!disabled) onChange(choices[next]!.value);
  };
  const cls =
    kind === 'segment'
      ? styles.segment
      : kind === 'tile'
        ? styles.tile
        : kind === 'point'
          ? styles.point
          : kind === 'compact'
            ? styles.roomChip
            : styles.chip;
  const wrap =
    kind === 'segment'
      ? styles.segmented
      : kind === 'tile'
        ? styles.tiles
        : kind === 'point'
          ? styles.points
          : kind === 'compact'
            ? styles.roomGrid
            : styles.chips;
  return (
    <div
      role="radiogroup"
      aria-label={groupLabel}
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      className={wrap}
    >
      {choices.map((c, i) => {
        const checked = i === at;
        return (
          <button
            key={String(c.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className={cls}
            onClick={() => !disabled && onChange(c.value)}
            onKeyDown={(e) => move(e, i)}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}
