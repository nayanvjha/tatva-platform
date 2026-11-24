import { CircleAlert } from 'lucide-react';
import {
  useId,
  type InputHTMLAttributes,
  type Ref,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import styles from './field.module.css';

/** TextField for the web (06 §12.9): visible label, 52 px boxed field, helper or error below. */
export function Field({
  label,
  helper,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  helper?: ReactNode;
  error?: string | null;
  ref?: Ref<HTMLInputElement>;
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

function Below({ id, error, helper }: { id: string; error?: string | null; helper?: ReactNode }) {
  return error ? (
    <p id={`${id}-error`} className={styles.error} role="alert">
      <CircleAlert size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      {error}
    </p>
  ) : helper ? (
    <p id={`${id}-help`} className={styles.help}>
      {helper}
    </p>
  ) : null;
}

/** Multi-line text field with the same label, helper and error rules as Field. */
export function TextAreaField({
  label,
  helper,
  error,
  ...input
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  helper?: ReactNode;
  error?: string | null;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  return (
    <div className={styles.wrap}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <textarea
        id={id}
        className={`${styles.input} ${styles.textarea}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : helper ? `${id}-help` : undefined}
        {...input}
      />
      <Below id={id} error={error} helper={helper} />
    </div>
  );
}

/** Native select with a visible label. */
export function SelectField({
  label,
  helper,
  error,
  children,
  ...select
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  helper?: ReactNode;
  error?: string | null;
  children: ReactNode;
  ref?: Ref<HTMLSelectElement>;
}) {
  const id = useId();
  return (
    <div className={styles.wrap}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select
        id={id}
        className={styles.input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : helper ? `${id}-help` : undefined}
        {...select}
      >
        {children}
      </select>
      <Below id={id} error={error} helper={helper} />
    </div>
  );
}

/** Checkbox with its label on the right; the whole row is the target. */
export function CheckboxField({
  label,
  helper,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; helper?: string }) {
  const id = useId();
  return (
    <div className={styles.check}>
      <input
        id={id}
        type="checkbox"
        aria-describedby={helper ? `${id}-help` : undefined}
        {...input}
      />
      <div className={styles.wrap}>
        <label htmlFor={id} className={styles.checkLabel}>
          {label}
        </label>
        {helper ? (
          <p id={`${id}-help`} className={styles.help}>
            {helper}
          </p>
        ) : null}
      </div>
    </div>
  );
}
