import { CircleAlert } from 'lucide-react';
import { useId, type InputHTMLAttributes } from 'react';
import styles from './field.module.css';

/** TextField for the web (06 §12.9): visible label, 52 px boxed field, helper or error below. */
export function Field({
  label,
  helper,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  helper?: string;
  error?: string | null;
}) {
  const id = useId();
  const describedBy = error ? `${id}-error` : helper ? `${id}-help` : undefined;
  return (
    <div className={styles.wrap}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        id={id}
        className={styles.input}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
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
