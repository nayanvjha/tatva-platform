'use client';

import { CEILING_MAX_MM, CEILING_MIN_MM, parseLength } from '@tatva/design';
import { useState } from 'react';
import { len, type Units } from './format';
import styles from './studio.module.css';

/**
 * G-22 (`features.plan_ceilings`): a room's own ceiling height in the room inspector. Empty means
 * the plan's clear height (shown as the placeholder). Accepts the same lengths as every length
 * field ("2700", "2.7 m", "9 ft"); applies on Enter or when it loses focus.
 */
export type CeilingInput = { ok: true; mm: number | null } | { ok: false; message: string };

export function parseCeilingInput(text: string): CeilingInput {
  const t = text.trim();
  if (!t) return { ok: true, mm: null };
  const v = parseLength(t);
  if (v === null) return { ok: false, message: 'Type a height such as 2700, 2.7 m or 9 ft.' };
  const mm = Math.round(v);
  if (mm < CEILING_MIN_MM || mm > CEILING_MAX_MM)
    return {
      ok: false,
      message: `A ceiling height must be from ${CEILING_MIN_MM.toLocaleString('en-IN')} mm to ${CEILING_MAX_MM.toLocaleString('en-IN')} mm.`,
    };
  return { ok: true, mm };
}

export function CeilingHeightField({
  value,
  fallbackMm,
  units,
  onCommit,
}: {
  /** The room's own height, or undefined when it takes the plan's. */
  value: number | undefined;
  /** The plan's clear height, used when the field is empty. */
  fallbackMm: number;
  units: Units;
  onCommit: (mm: number | null) => void;
}) {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [prev, setPrev] = useState(shown);
  if (prev !== shown) {
    // The plan changed underneath (undo, another room): show the new value.
    setPrev(shown);
    setText(shown);
    setError(null);
  }
  const commit = () => {
    const r = parseCeilingInput(text);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setError(null);
    if (r.mm === (value ?? null)) return;
    onCommit(r.mm);
  };
  return (
    <label className={styles.field}>
      <span>Ceiling height</span>
      <input
        className={`${styles.input} ${error ? styles.inputError : ''}`}
        value={text}
        inputMode="decimal"
        placeholder={`${len(fallbackMm, units)} (the plan's height)`}
        aria-invalid={error !== null}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      {error ? (
        <span className={styles.error}>{error}</span>
      ) : (
        <span className={styles.caption}>Leave empty to use the plan&apos;s height.</span>
      )}
    </label>
  );
}
