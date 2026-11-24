import styles from './ui.module.css';

export type ButtonVariant =
  'primary' | 'secondary' | 'tertiary' | 'destructive' | 'destructive-confirm';

const VARIANT: Record<ButtonVariant, string | undefined> = {
  primary: styles.primary,
  secondary: styles.secondary,
  tertiary: styles.tertiary,
  destructive: styles.destructive,
  'destructive-confirm': styles.destructiveConfirm,
};

/** Button classes, usable from server components (a link drawn as a button). */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: 'sm' | 'md' = 'md',
  full = false,
): string {
  return [
    styles.button,
    VARIANT[variant],
    size === 'sm' ? styles.sm : styles.md,
    full ? styles.full : '',
  ].join(' ');
}
