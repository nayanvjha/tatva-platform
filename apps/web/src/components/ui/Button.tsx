'use client';

import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import styles from './ui.module.css';

type Variant = 'primary' | 'secondary' | 'tertiary' | 'destructive' | 'destructive-confirm';

const VARIANT: Record<Variant, string | undefined> = {
  primary: styles.primary,
  secondary: styles.secondary,
  tertiary: styles.tertiary,
  destructive: styles.destructive,
  'destructive-confirm': styles.destructiveConfirm,
};

export function buttonClass(variant: Variant = 'primary', size: 'sm' | 'md' = 'md'): string {
  return [styles.button, VARIANT[variant], size === 'sm' ? styles.sm : styles.md].join(' ');
}

/**
 * Button (06 §12.7). Disabled uses aria-disabled so the reason stays reachable by keyboard;
 * navigation uses <a> (ButtonLink).
 */
export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  disabled,
  loading,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md';
  /** An icon element, e.g. <ShieldCheck size={20} strokeWidth={1.5} aria-hidden />. */
  icon?: ReactNode;
  loading?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  const inactive = disabled || loading;
  return (
    <button
      type="button"
      {...rest}
      className={buttonClass(variant, size)}
      aria-disabled={inactive || undefined}
      aria-busy={loading || undefined}
      onClick={inactive ? (e) => e.preventDefault() : onClick}
    >
      {loading ? <span className={styles.spinner} aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = 'secondary',
  size = 'md',
  children,
}: {
  href: string;
  variant?: Variant;
  size?: 'sm' | 'md';
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant, size)}>
      {children}
    </Link>
  );
}
