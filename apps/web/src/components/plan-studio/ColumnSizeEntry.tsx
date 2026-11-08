'use client';

import { COLUMN_MAX_MM, COLUMN_MIN_MM } from '@tatva/design';
import { useId } from 'react';
import { parseTypedLength, type Units } from './format';
import styles from './studio.module.css';

export interface ColumnSizeText {
  width: string;
  depth: string;
}

/** The column size typed in the toolbar, or the reason it cannot be used yet (DS-014). */
export function readColumnSize(
  text: ColumnSizeText,
  units: Units,
): { width_mm: number; depth_mm: number } | { message: string } {
  const w = parseTypedLength(text.width, units);
  const d = parseTypedLength(text.depth, units);
  if (w === null || d === null)
    return { message: 'Type the width and depth. Tatva does not size columns.' };
  if (w < COLUMN_MIN_MM || d < COLUMN_MIN_MM || w > COLUMN_MAX_MM || d > COLUMN_MAX_MM)
    return {
      message: `Each side must be ${COLUMN_MIN_MM} to ${COLUMN_MAX_MM.toLocaleString('en-IN')} mm.`,
    };
  return { width_mm: w, depth_mm: d };
}

/**
 * Width and depth for the Column tool (DS-014 section 7). The fields start empty and keep what the
 * person typed last; there is no default "structural" size. Until both hold a size in the limits,
 * a click on the canvas says why it cannot place a column.
 */
export function ColumnSizeEntry({
  value,
  units,
  onChange,
}: {
  value: ColumnSizeText;
  units: Units;
  onChange: (next: ColumnSizeText) => void;
}) {
  const id = useId();
  const read = readColumnSize(value, units);
  const empty = !value.width.trim() && !value.depth.trim();
  return (
    <span className={styles.typedEntry} role="group" aria-label="Column size">
      <label className={styles.typedField}>
        <span>Width</span>
        <input
          className={`${styles.input} ${'message' in read && !empty ? styles.inputError : ''}`}
          value={value.width}
          inputMode="decimal"
          placeholder={units === 'metric' ? '300 mm' : '12 in'}
          aria-describedby={`${id}-msg`}
          onChange={(e) => onChange({ ...value, width: e.target.value })}
        />
      </label>
      <label className={styles.typedField}>
        <span>Depth</span>
        <input
          className={`${styles.input} ${'message' in read && !empty ? styles.inputError : ''}`}
          value={value.depth}
          inputMode="decimal"
          placeholder={units === 'metric' ? '450 mm' : '18 in'}
          aria-describedby={`${id}-msg`}
          onChange={(e) => onChange({ ...value, depth: e.target.value })}
        />
      </label>
      <span
        id={`${id}-msg`}
        className={'message' in read && !empty ? styles.error : styles.caption}
      >
        {'message' in read ? read.message : 'Click where the column centre goes. Drawn only.'}
      </span>
    </span>
  );
}
