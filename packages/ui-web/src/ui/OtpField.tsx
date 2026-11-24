'use client';

import { CircleAlert, CircleCheck, Clock, Lock, type LucideIcon } from 'lucide-react';
import { useId, useRef, useState, type Ref } from 'react';
import styles from './otp.module.css';
import { completesOtp, currentOtpCell, OTP_LENGTH, sanitizeOtp } from './otp';

export type OtpState = 'default' | 'verifying' | 'invalid' | 'expired' | 'locked' | 'success';

const LINE: Record<OtpState, { text?: string; icon?: LucideIcon; tone?: 'danger' | 'success' }> = {
  default: {},
  verifying: { text: 'Checking the code' },
  invalid: { icon: CircleAlert, tone: 'danger' },
  expired: { text: 'That code has expired.', icon: Clock, tone: 'danger' },
  locked: { text: 'Too many tries.', icon: Lock, tone: 'danger' },
  success: { text: 'Code accepted', icon: CircleCheck, tone: 'success' },
};

/**
 * OtpField for the console (kit 40.6, ADM-23): one input named "6-digit code" drawn as six
 * boxed cells (48 × 52, radius 14, gap 8). Typing or pasting keeps digits only; the sixth digit
 * calls `onComplete` once. States as on native: verifying (read-only), invalid (the caller's
 * line), expired, locked (input disabled) and success.
 */
export function OtpField({
  value,
  onChange,
  onComplete,
  state = 'default',
  message,
  label = '6-digit code',
  name,
  autoFocus,
  ref,
}: {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (code: string) => void;
  state?: OtpState;
  /** Replaces the state's default line, e.g. the tries left or a countdown. */
  message?: string;
  label?: string;
  name?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const last = useRef(value);
  const line = message ?? LINE[state].text;
  const Icon = LINE[state].icon;
  const locked = state === 'locked';
  const readOnly = state === 'verifying' || state === 'success';
  const current = focused && !locked && !readOnly ? currentOtpCell(value) : -1;
  return (
    <div className={styles.wrap} data-state={state}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.row}>
        {Array.from({ length: OTP_LENGTH }, (_, i) => (
          <span
            key={i}
            className={styles.cell}
            data-current={i === current || undefined}
            aria-hidden="true"
          >
            {value[i] ?? ''}
          </span>
        ))}
        <input
          ref={ref}
          id={id}
          name={name}
          className={styles.input}
          value={value}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus={autoFocus}
          disabled={locked}
          readOnly={readOnly}
          aria-invalid={state === 'invalid' || state === 'expired' || undefined}
          aria-describedby={line ? `${id}-line` : undefined}
          aria-busy={state === 'verifying' || undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const next = sanitizeOtp(e.target.value);
            const previous = last.current;
            last.current = next;
            onChange(next);
            if (onComplete && completesOtp(previous, next)) onComplete(next);
          }}
        />
      </div>
      {line ? (
        <p
          id={`${id}-line`}
          className={styles.line}
          data-tone={LINE[state].tone}
          role={LINE[state].tone === 'danger' ? 'alert' : 'status'}
        >
          {state === 'verifying' ? (
            <span className={styles.spinner} aria-hidden="true" />
          ) : Icon ? (
            <Icon size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          ) : null}
          {line}
        </p>
      ) : null}
    </div>
  );
}
