'use client';

import { Minus, Plus } from 'lucide-react';
import { useId } from 'react';
import styles from './controls.module.css';

/**
 * Stepper (kit k-stepper): label, a 44 outline minus, the value in an 88 × 52 box, a 44 outline
 * plus. The value is also typed directly (digits only). Both buttons stop at the bounds;
 * read-only and disabled turn the whole control off.
 */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 10_000,
  readOnly = false,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const off = readOnly || disabled;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <div className={styles.stepper}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <span className={styles.stepperRow}>
        <button
          type="button"
          className={styles.stepButton}
          aria-label="Decrease"
          aria-controls={id}
          aria-disabled={off || value <= min || undefined}
          onClick={() => !off && value > min && onChange(clamp(value - 1))}
        >
          <Minus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        </button>
        <input
          id={id}
          className={styles.stepValue}
          inputMode="numeric"
          value={String(value)}
          readOnly={readOnly}
          disabled={disabled}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '');
            onChange(clamp(digits === '' ? min : Number(digits)));
          }}
        />
        <button
          type="button"
          className={styles.stepButton}
          aria-label="Increase"
          aria-controls={id}
          aria-disabled={off || value >= max || undefined}
          onClick={() => !off && value < max && onChange(clamp(value + 1))}
        >
          <Plus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}
