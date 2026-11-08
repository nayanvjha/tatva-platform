'use client';

import { useId, useState } from 'react';
import type { ChainInfo } from './Canvas2D';
import { parseAngle, parseTypedLength, type Units } from './format';
import styles from './studio.module.css';

/** The least wall length (`add_wall` refuses shorter). */
const MIN_WALL_MM = 100;

/** The parsed next corner, or the message to show under the field that is wrong. */
export function readTypedCorner(
  lengthText: string,
  angleText: string | null,
  liveAngle: number | null,
  units: Units,
): { length_mm: number; angle_deg: number } | { field: 'length' | 'angle'; message: string } {
  const L = parseTypedLength(lengthText, units);
  if (L === null || L < MIN_WALL_MM)
    return {
      field: 'length',
      message: units === 'metric' ? 'Type a length over 100 mm' : 'Type a length over 4 in',
    };
  const a = angleText === null ? liveAngle : parseAngle(angleText);
  if (a === null) return { field: 'angle', message: 'Type an angle in degrees, such as 30' };
  return { length_mm: L, angle_deg: a };
}

/**
 * Typed Length and Angle for the next wall corner (DS-013 sub-task 12). Enter in either field
 * places the corner; Esc ends the chain (the canvas listens for it); Tab moves between them. The
 * angle follows the pointer's snapped angle until the person types one (D-DS-105: degrees
 * anticlockwise from the sheet's left-to-right line). A bad value keeps the chain open and says
 * why under the field.
 */
export function TypedEntry({
  units,
  chain,
  onPlace,
}: {
  units: Units;
  chain: ChainInfo | null;
  onPlace: (lengthMm: number, angleDeg: number) => void;
}) {
  const id = useId();
  const [lengthText, setLengthText] = useState('');
  const [angleText, setAngleText] = useState<string | null>(null);
  const [error, setError] = useState<{ field: 'length' | 'angle'; message: string } | null>(null);
  const live = chain?.angle_deg ?? null;
  const submit = () => {
    const r = readTypedCorner(lengthText, angleText, live, units);
    if ('field' in r) {
      setError(r);
      return;
    }
    setError(null);
    setLengthText('');
    setAngleText(null);
    onPlace(r.length_mm, r.angle_deg);
  };
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    submit();
  };
  const off = !chain;
  return (
    <span className={styles.typedEntry} role="group" aria-label="Next corner">
      <label className={styles.typedField}>
        <span>Length</span>
        <input
          className={`${styles.input} ${error?.field === 'length' ? styles.inputError : ''}`}
          value={lengthText}
          inputMode="decimal"
          disabled={off}
          placeholder={units === 'metric' ? '3.6 m' : '11 ft 10 in'}
          aria-invalid={error?.field === 'length'}
          aria-describedby={`${id}-msg`}
          onChange={(e) => setLengthText(e.target.value)}
          onKeyDown={enter}
        />
      </label>
      <label className={styles.typedField}>
        <span>Angle</span>
        <input
          className={`${styles.input} ${error?.field === 'angle' ? styles.inputError : ''}`}
          value={angleText ?? (live === null ? '' : String(live))}
          inputMode="decimal"
          disabled={off}
          placeholder="degrees"
          aria-invalid={error?.field === 'angle'}
          aria-describedby={`${id}-msg`}
          onChange={(e) => setAngleText(e.target.value)}
          onKeyDown={enter}
        />
      </label>
      <span id={`${id}-msg`} className={error ? styles.error : styles.caption}>
        {error
          ? error.message
          : off
            ? 'Click the first corner, then type a length.'
            : 'Enter places the corner. Angles go anticlockwise from left to right.'}
      </span>
      {/* Snap words, said politely and only when they change (DS-013 section 7). */}
      <span className={styles.srOnly} role="status" aria-live="polite">
        {chain?.label ? `Snapped ${chain.label}` : ''}
      </span>
    </span>
  );
}
