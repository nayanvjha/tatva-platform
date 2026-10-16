'use client';

import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type Ref } from 'react';
import styles from './field.module.css';

/**
 * Password field with a show or hide toggle (ADM-01 "Password shown"): the eye button sits inside
 * the field, is named "Show password" or "Hide password", reports aria-pressed and swaps its icon
 * with no layout shift. Label, helper and error follow Field.
 */
export function PasswordField({
  label,
  helper,
  error,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: string;
  helper?: string;
  error?: string | null;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const describedBy = error ? `${id}-error` : helper ? `${id}-help` : undefined;
  return (
    <div className={styles.wrap}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.box}>
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="current-password"
          {...input}
        />
        <button
          type="button"
          className={styles.reveal}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={id}
          disabled={input.disabled}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? (
            <EyeOff size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          ) : (
            <Eye size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          )}
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          <CircleAlert size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          {error}
        </p>
      ) : helper ? (
        <p id={`${id}-help`} className={styles.help}>
          {helper}
        </p>
      ) : null}
    </div>
  );
}
