'use client';

import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { buttonClass, type ButtonSize, type ButtonVariant } from './button-class';
import styles from './ui.module.css';

type Variant = ButtonVariant;

/**
 * Button (06 §12.7). Disabled uses aria-disabled so the reason stays reachable by keyboard;
 * navigation uses <a> (ButtonLink). Loading keeps the width and can swap the label for its
 * present participle (`loadingLabel`). `onInactiveClick` runs when a disabled button is pressed,
 * so a form can show what is missing (ADM-01 "Empty fields on submit", ReasonDialog "Missing
 * reason") while the button still reads as not ready.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  full = false,
  icon,
  disabled,
  loading,
  loadingLabel,
  onInactiveClick,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: ButtonSize;
  /** Full width of its column (sign-in panel, dialogs below 480). */
  full?: boolean;
  /** An icon element, e.g. <ShieldCheck size={20} strokeWidth={1.5} aria-hidden />. */
  icon?: ReactNode;
  loading?: boolean;
  /** The present participle shown while loading, e.g. "Signing in" (kit Button). */
  loadingLabel?: ReactNode;
  onInactiveClick?: () => void;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  const inactive = disabled || loading;
  return (
    <button
      type="button"
      {...rest}
      className={buttonClass(variant, size, full)}
      aria-disabled={inactive || undefined}
      aria-busy={loading || undefined}
      onClick={
        inactive
          ? (e) => {
              e.preventDefault();
              if (disabled && !loading) onInactiveClick?.();
            }
          : onClick
      }
    >
      {loading ? <span className={styles.spinner} aria-hidden="true" /> : icon}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
}

/**
 * A link drawn as a button. `disabled` renders a non-link span with aria-disabled (offline, or a
 * pager end), so it cannot be followed and is still announced.
 */
export function ButtonLink({
  href,
  variant = 'secondary',
  size = 'md',
  icon,
  disabled = false,
  full = false,
  children,
  ...rest
}: {
  href: string;
  variant?: Variant;
  size?: ButtonSize;
  icon?: ReactNode;
  disabled?: boolean;
  /** Full width of its column (the case's "Next report"). */
  full?: boolean;
  children: ReactNode;
  'aria-describedby'?: string;
  'aria-label'?: string;
}) {
  if (disabled) {
    return (
      <span
        role="link"
        aria-disabled="true"
        className={buttonClass(variant, size, full)}
        aria-describedby={rest['aria-describedby']}
        aria-label={rest['aria-label']}
      >
        {icon}
        {children}
      </span>
    );
  }
  return (
    <Link href={href} className={buttonClass(variant, size, full)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}
